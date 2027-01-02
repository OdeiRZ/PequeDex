<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Laravel\Sanctum\PersonalAccessToken;

/**
 * Los dispositivos con la sesión abierta: cada inicio de sesión es un token de 120 días, y
 * sin esto la única forma de cerrar la de un móvil perdido era cambiar la contraseña.
 */
class SessionController extends Controller
{
    /** Con este nombre se guardaban todas antes de que la app dijera desde dónde se entra. */
    public const UNNAMED = 'PequeDex';

    public function index(Request $request): JsonResponse
    {
        $current = $this->currentId($request);

        $sessions = $request->user()->tokens()
            // Las caducadas siguen en la tabla hasta el siguiente inicio de sesión.
            ->when(config('sanctum.expiration'), fn ($query, $minutes) => $query
                ->where('created_at', '>=', now()->subMinutes((int) $minutes)))
            ->get()
            ->sortByDesc(fn (PersonalAccessToken $token) => $token->last_used_at ?? $token->created_at)
            ->map(fn (PersonalAccessToken $token) => [
                'id' => $token->id,
                'device_name' => $token->name === self::UNNAMED ? null : $token->name,
                'last_used_at' => ($token->last_used_at ?? $token->created_at)?->toIso8601String(),
                'current' => $token->id === $current,
            ])
            ->values();

        return response()->json(['data' => $sessions]);
    }

    public function destroy(Request $request, int $session): Response
    {
        // La de otra persona y la que ya no existe contestan igual.
        abort_if($request->user()->tokens()->whereKey($session)->delete() === 0, 404);

        return response()->noContent();
    }

    /** Todas menos la que hace la petición. */
    public function destroyOthers(Request $request): Response
    {
        $request->user()->tokens()->whereKeyNot($this->currentId($request))->delete();

        return response()->noContent();
    }

    /** `data_get`: con `actingAs()` (tests) el token es transitorio y no tiene id. */
    private function currentId(Request $request): ?int
    {
        return data_get($request->user()->currentAccessToken(), 'id');
    }
}
