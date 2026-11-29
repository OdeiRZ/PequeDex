<?php

namespace App\Http\Controllers\Auth;

use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\DeleteAccountRequest;
use App\Http\Requests\Auth\UpdateActionBarCategoriesRequest;
use App\Http\Requests\Auth\UpdateAlertsEnabledRequest;
use App\Http\Requests\Auth\UpdateAvatarRequest;
use App\Http\Requests\Auth\UpdateDefaultDiaperSizeRequest;
use App\Http\Requests\Auth\UpdateDefaultFeedDurationRequest;
use App\Http\Requests\Auth\UpdateDefaultTemperatureMethodRequest;
use App\Http\Requests\Auth\UpdateInteractionFeedbackEnabledRequest;
use App\Http\Requests\Auth\UpdateMilestonesEnabledRequest;
use App\Http\Requests\Auth\UpdatePasswordRequest;
use App\Http\Requests\Auth\UpdatePredictionsEnabledRequest;
use App\Http\Requests\Auth\UpdateProfileRequest;
use App\Http\Requests\Auth\UpdateSoundsEnabledRequest;
use App\Http\Requests\Auth\UpdateStatsEnabledRequest;
use App\Http\Requests\Auth\UpdateSwipeToDeleteEnabledRequest;
use App\Http\Requests\Auth\UpdateTemperaturePanelEnabledRequest;
use App\Http\Requests\Auth\UpdateTodaySummaryEnabledRequest;
use App\Models\User;
use App\Services\Users\AccountDeleter;
use App\Services\Users\AvatarProcessor;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;
use RuntimeException;

class ProfileController extends Controller
{
    public function update(UpdateProfileRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $emailChanged = $request->validated('email') !== mb_strtolower($user->email);

        $user->forceFill([
            'name' => $request->validated('name'),
            'email' => $request->validated('email'),
            // El email nuevo no está confirmado: se vuelve a verificar.
            ...($emailChanged ? ['email_verified_at' => null] : []),
        ])->save();

        if ($emailChanged && config('auth.require_email_verification')) {
            try {
                $user->sendEmailVerificationNotification();
            } catch (\Throwable $e) {
                report($e);
            }
        }

        return response()->json($user);
    }

    public function updateActionBarCategories(UpdateActionBarCategoriesRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['action_bar_categories' => $request->validated('action_bar_categories')]);

        return response()->json($user);
    }

    public function updatePredictionsEnabled(UpdatePredictionsEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['predictions_enabled' => $request->validated('predictions_enabled')]);

        return response()->json($user);
    }

    public function updateSwipeToDeleteEnabled(UpdateSwipeToDeleteEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['swipe_to_delete_enabled' => $request->validated('swipe_to_delete_enabled')]);

        return response()->json($user);
    }

    public function updateTodaySummaryEnabled(UpdateTodaySummaryEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['today_summary_enabled' => $request->validated('today_summary_enabled')]);

        return response()->json($user);
    }

    public function updateInteractionFeedbackEnabled(UpdateInteractionFeedbackEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['interaction_feedback_enabled' => $request->validated('interaction_feedback_enabled')]);

        return response()->json($user);
    }

    public function updateDefaultDiaperSize(UpdateDefaultDiaperSizeRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['default_diaper_size' => $request->validated('default_diaper_size')]);

        return response()->json($user);
    }

    public function updateDefaultTemperatureMethod(UpdateDefaultTemperatureMethodRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['default_temperature_method' => $request->validated('default_temperature_method')]);

        return response()->json($user);
    }

    public function updateDefaultFeedDuration(UpdateDefaultFeedDurationRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update([
            'default_feed_duration_minutes' => $request->validated('default_feed_duration_minutes'),
        ]);

        return response()->json($user);
    }

    public function updateSoundsEnabled(UpdateSoundsEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['sounds_enabled' => $request->validated('sounds_enabled')]);

        return response()->json($user);
    }

    public function updateStatsEnabled(UpdateStatsEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['stats_enabled' => $request->validated('stats_enabled')]);

        return response()->json($user);
    }

    public function updateAlertsEnabled(UpdateAlertsEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['alerts_enabled' => $request->validated('alerts_enabled')]);

        return response()->json($user);
    }

    public function updateTemperaturePanelEnabled(UpdateTemperaturePanelEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['temperature_panel_enabled' => $request->validated('temperature_panel_enabled')]);

        return response()->json($user);
    }

    public function updateMilestonesEnabled(UpdateMilestonesEnabledRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['milestones_enabled' => $request->validated('milestones_enabled')]);

        return response()->json($user);
    }

    /**
     * Borra la cuenta (pide la contraseña). Los bebés que solo cuidaba esta
     * persona se borran con su historial; los compartidos se quedan para el
     * otro cuidador. Ver `AccountDeleter`.
     */
    public function destroy(DeleteAccountRequest $request, AccountDeleter $deleter): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        return response()->json($deleter->delete($user));
    }

    public function updatePassword(UpdatePasswordRequest $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->update(['password' => Hash::make($request->validated('password'))]);

        // Cambiar la contraseña cierra la sesión en el resto de dispositivos
        // (un móvil perdido o prestado seguía dentro); esta se conserva.
        // `data_get`: con `actingAs()` (tests) el token es transitorio y no tiene id.
        $currentId = data_get($user->currentAccessToken(), 'id');
        $user->tokens()
            ->when($currentId !== null, fn ($query) => $query->whereKeyNot($currentId))
            ->delete();

        return response()->json(status: 204);
    }

    public function updateAvatar(UpdateAvatarRequest $request, AvatarProcessor $processor): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        // AvatarProcessor throws for a problem with the image itself (not
        // readable, or absurdly large pixel dimensions) - that's the
        // client's input, not a server failure, so it's converted to the
        // same 422 shape as any other validation error instead of
        // escaping as an uncaught 500 (hallazgo de una auditoría de
        // código: el mensaje ya escrito en español nunca llegaba al
        // cliente).
        try {
            $avatar = $processor->process($request->file('avatar'));
        } catch (RuntimeException $e) {
            throw ValidationException::withMessages(['avatar' => [$e->getMessage()]]);
        }

        $user->setAvatar($avatar);

        return response()->json($user);
    }

    // No file to clean up on disk - the avatar only ever lives in its
    // user_avatars row, so removing it is just deleting that row.
    public function deleteAvatar(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $user->setAvatar(null);

        return response()->json(status: 204);
    }
}
