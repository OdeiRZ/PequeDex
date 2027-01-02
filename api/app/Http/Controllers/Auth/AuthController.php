<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\LoginRequest;
use App\Http\Requests\Auth\RegisterRequest;
use App\Models\Baby;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

class AuthController extends Controller
{
    /**
     * Envuelto en transacción (mismo motivo que BabyController::store()):
     * sin ella, un fallo entre crear el usuario y unirlo al bebé dejaría
     * una cuenta ya creada pero sin el bebé de la invitación - un login
     * manual después, ya sin código a mano, no tiene forma de recuperar
     * esa unión.
     */
    public function register(RegisterRequest $request): JsonResponse
    {
        [$user, $token] = DB::transaction(function () use ($request) {
            $user = User::create([
                'name' => $request->validated('name'),
                'email' => $request->validated('email'),
                'password' => Hash::make($request->validated('password')),
            ]);

            // invite_code ya validado contra babies.invite_code
            // (RegisterRequest, exists:babies,invite_code) - si llega
            // aquí, el bebé existe de verdad.
            $inviteCode = $request->validated('invite_code');
            if ($inviteCode !== null) {
                Baby::where('invite_code', $inviteCode)->firstOrFail()->users()->attach($user);
            }

            return [$user, $this->openSession($user, $request->validated('device_name'))];
        });

        // Solo si la verificación está encendida (config/auth.php): apagada, el
        // correo no serviría de nada. A mejor esfuerzo: si el envío falla (p. ej.
        // el remitente de pruebas de Resend solo entrega al dueño de la cuenta),
        // el registro NO se rompe; la persona puede pedir el reenvío después.
        if (config('auth.require_email_verification')) {
            try {
                $user->sendEmailVerificationNotification();
            } catch (Throwable $e) {
                Log::warning('No se pudo enviar el correo de confirmación al registrarse: '.$e->getMessage());
            }
        }

        return response()->json([
            'user' => $user,
            'token' => $token,
        ], 201);
    }

    public function login(LoginRequest $request): JsonResponse
    {
        $user = User::whereRaw('lower(email) = ?', [$request->validated('email')])->first();

        // Con un email que no existe también se calcula un hash: si no, la respuesta
        // llega antes y el tiempo delata qué emails están registrados.
        $hash = $user === null ? Hash::make(Str::random(32)) : $user->password;

        if (! Hash::check($request->validated('password'), $hash) || ! $user) {
            throw ValidationException::withMessages([
                'email' => [__('auth.failed')],
            ]);
        }

        $token = $this->openSession($user, $request->validated('device_name'));
        $this->pruneExpiredTokens($user);

        return response()->json([
            'user' => $user,
            'token' => $token,
        ]);
    }

    private function openSession(User $user, ?string $deviceName): string
    {
        return $user->createToken($deviceName ?? SessionController::UNNAMED)->plainTextToken;
    }

    /**
     * Cada inicio de sesión crea un token y los caducados (más viejos que
     * sanctum.expiration, que se cuenta desde created_at porque expires_at
     * queda vacío con la caducidad global) ya no sirven para nada pero se
     * quedaban en la tabla para siempre: no hay planificador que corra
     * sanctum:prune-expired en Render. Se borran los de esta persona aquí.
     */
    private function pruneExpiredTokens(User $user): void
    {
        $minutes = config('sanctum.expiration');
        if (! $minutes) {
            return;
        }

        $user->tokens()->where('created_at', '<', now()->subMinutes((int) $minutes))->delete();
    }

    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()->delete();

        return response()->json(status: 204);
    }
}
