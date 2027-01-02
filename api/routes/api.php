<?php

use App\Http\Controllers\Auth\AccountExportController;
use App\Http\Controllers\Auth\AuthController;
use App\Http\Controllers\Auth\EmailVerificationController;
use App\Http\Controllers\Auth\PasswordResetController;
use App\Http\Controllers\Auth\ProfileController;
use App\Http\Controllers\Auth\SessionController;
use App\Http\Controllers\Babies\BabyController;
use App\Http\Controllers\Babies\BootstrapController;
use App\Http\Controllers\Babies\TimelineController;
use App\Http\Controllers\Contractions\ContractionController;
use App\Http\Controllers\Contractions\ContractionsExportController;
use App\Http\Controllers\DiaperChanges\DiaperChangeController;
use App\Http\Controllers\Feeds\FeedController;
use App\Http\Controllers\Feeds\FeedPredictionController;
use App\Http\Controllers\GrowthMeasurements\GrowthMeasurementController;
use App\Http\Controllers\GrowthMeasurements\GrowthReferenceController;
use App\Http\Controllers\Milestones\MilestoneController;
use App\Http\Controllers\Sleeps\SleepController;
use App\Http\Controllers\Sleeps\SleepPredictionController;
use App\Http\Controllers\Stats\StatsExportController;
use App\Http\Controllers\Temperatures\TemperatureController;
use App\Http\Controllers\Vaccinations\CheckupController;
use App\Http\Controllers\Vaccinations\VaccinationController;
use App\Http\Controllers\VitaminD\VitaminDDoseController;
use App\Http\Controllers\VitaminD\VitaminDScheduleController;
use App\Http\Middleware\EnsureEmailIsVerifiedWhenRequired;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

// Los identificadores son números: uno de otra forma (o tan largo que no cabe en un
// bigint) no existe, y tiene que ser un 404 y no un error de PostgreSQL (500).
Route::patterns(array_fill_keys([
    'baby', 'feed', 'sleep', 'contraction', 'diaperChange', 'vaccination', 'checkup',
    'temperature', 'growthMeasurement', 'milestone', 'session',
], '[0-9]{1,18}'));

// Cada `throttle:N,1` lleva un nombre propio (tercer parámetro). Sin él la clave es solo
// el usuario y todas las rutas comparten contador: guardar seis hitos en un minuto
// dejaba sin poder cambiar la contraseña ni la foto.
Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:6,1,register');
Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:login');
Route::post('/forgot-password', [PasswordResetController::class, 'sendResetLink'])->middleware('throttle:6,1,forgot-password');
Route::post('/reset-password', [PasswordResetController::class, 'reset'])->middleware('throttle:6,1,reset-password');
// Confirmar el email desde el enlace del correo: sin sesión (puede abrirse en otro
// dispositivo); la protege la firma, relativa por si el host público difiere del
// que ve el servidor detrás de Render.
Route::get('/email/verify/{id}/{hash}', [EmailVerificationController::class, 'verify'])
    ->middleware(['signed:relative', 'throttle:6,1,email-verify'])
    ->name('verification.verify');

// Techo general por usuario, muy por encima del uso normal (el sondeo del
// Dashboard, la cola sin conexión al reconectar...): solo frena abusos. Además,
// exige el email confirmado si REQUIRE_EMAIL_VERIFICATION está activo (apagado
// por defecto, ver config/auth.php).
Route::middleware(['auth:sanctum', 'throttle:api', EnsureEmailIsVerifiedWhenRequired::class])->group(function () {
    Route::post('/email/verification-notification', [EmailVerificationController::class, 'resend'])->middleware('throttle:6,1,email-resend');
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/user', fn (Request $request) => $request->user());
    Route::put('/user', [ProfileController::class, 'update']);
    Route::put('/user/action-bar', [ProfileController::class, 'updateActionBarCategories']);
    Route::put('/user/predictions', [ProfileController::class, 'updatePredictionsEnabled']);
    Route::put('/user/swipe-to-delete', [ProfileController::class, 'updateSwipeToDeleteEnabled']);
    Route::put('/user/today-summary', [ProfileController::class, 'updateTodaySummaryEnabled']);
    Route::put('/user/interaction-feedback', [ProfileController::class, 'updateInteractionFeedbackEnabled']);
    Route::put('/user/default-diaper-size', [ProfileController::class, 'updateDefaultDiaperSize']);
    Route::put('/user/default-temperature-method', [ProfileController::class, 'updateDefaultTemperatureMethod']);
    Route::put('/user/default-feed-duration', [ProfileController::class, 'updateDefaultFeedDuration']);
    Route::put('/user/sounds', [ProfileController::class, 'updateSoundsEnabled']);
    Route::put('/user/stats', [ProfileController::class, 'updateStatsEnabled']);
    Route::put('/user/alerts', [ProfileController::class, 'updateAlertsEnabled']);
    Route::put('/user/temperature-panel', [ProfileController::class, 'updateTemperaturePanelEnabled']);
    Route::put('/user/milestones', [ProfileController::class, 'updateMilestonesEnabled']);
    Route::put('/user/password', [ProfileController::class, 'updatePassword'])->middleware('throttle:6,1,password');
    // Borrado de cuenta (pide la contraseña) y exportación de todos los datos.
    Route::delete('/user', [ProfileController::class, 'destroy'])->middleware('throttle:6,1,account-delete');
    // Dispositivos con la sesión abierta.
    Route::get('/user/sessions', [SessionController::class, 'index']);
    Route::delete('/user/sessions', [SessionController::class, 'destroyOthers']);
    Route::delete('/user/sessions/{session}', [SessionController::class, 'destroy']);
    Route::get('/user/export', [AccountExportController::class, 'show'])->middleware('throttle:exports');
    Route::post('/user/avatar', [ProfileController::class, 'updateAvatar'])->middleware('throttle:6,1,avatar');
    Route::delete('/user/avatar', [ProfileController::class, 'deleteAvatar']);

    Route::get('/babies', [BabyController::class, 'index']);
    // Throttled like the other write endpoints (hallazgo de una auditoría de
    // seguridad: era el único endpoint de escritura sin ningún límite).
    Route::post('/babies', [BabyController::class, 'store'])->middleware('throttle:10,1,baby-store');
    // Throttled like the other secret-guessing surfaces (login, password) -
    // the invite code's keyspace (32^8) makes brute-forcing impractical on
    // its own, but this was the one such endpoint with no rate limit at all.
    Route::post('/babies/join', [BabyController::class, 'join'])->middleware('throttle:10,1,baby-join');
    Route::get('/babies/{baby}', [BabyController::class, 'show']);
    Route::put('/babies/{baby}', [BabyController::class, 'update']);
    Route::delete('/babies/{baby}/leave', [BabyController::class, 'leave']);
    Route::delete('/babies/{baby}', [BabyController::class, 'destroy']);
    Route::post('/babies/{baby}/invite-code', [BabyController::class, 'regenerateInviteCode']);
    Route::get('/babies/{baby}/timeline', [TimelineController::class, 'index']);
    Route::get('/babies/{baby}/bootstrap', [BootstrapController::class, 'show']);

    Route::get('/babies/{baby}/feeds', [FeedController::class, 'index']);
    Route::post('/babies/{baby}/feeds', [FeedController::class, 'store']);
    Route::put('/babies/{baby}/feeds/{feed}', [FeedController::class, 'update']);
    Route::delete('/babies/{baby}/feeds/{feed}', [FeedController::class, 'destroy']);
    Route::get('/babies/{baby}/feed-prediction', [FeedPredictionController::class, 'show']);

    Route::get('/babies/{baby}/sleeps', [SleepController::class, 'index']);
    Route::post('/babies/{baby}/sleeps', [SleepController::class, 'store']);
    Route::put('/babies/{baby}/sleeps/{sleep}', [SleepController::class, 'update']);
    Route::delete('/babies/{baby}/sleeps/{sleep}', [SleepController::class, 'destroy']);
    Route::get('/babies/{baby}/sleep-prediction', [SleepPredictionController::class, 'show']);

    Route::get('/babies/{baby}/contractions', [ContractionController::class, 'index']);
    Route::post('/babies/{baby}/contractions', [ContractionController::class, 'store']);
    Route::put('/babies/{baby}/contractions/{contraction}', [ContractionController::class, 'update']);
    Route::delete('/babies/{baby}/contractions/{contraction}', [ContractionController::class, 'destroy']);
    Route::delete('/babies/{baby}/contractions', [ContractionController::class, 'destroyAll']);
    // Generar un PDF gasta mucha CPU en una instancia pequeña: límite propio.
    Route::get('/babies/{baby}/contractions/export', [ContractionsExportController::class, 'show'])->middleware('throttle:exports');
    Route::post('/babies/{baby}/stats/export', [StatsExportController::class, 'store'])->middleware('throttle:exports');

    Route::get('/babies/{baby}/diaper-changes', [DiaperChangeController::class, 'index']);
    Route::post('/babies/{baby}/diaper-changes', [DiaperChangeController::class, 'store']);
    Route::put('/babies/{baby}/diaper-changes/{diaperChange}', [DiaperChangeController::class, 'update']);
    Route::delete('/babies/{baby}/diaper-changes/{diaperChange}', [DiaperChangeController::class, 'destroy']);

    Route::get('/babies/{baby}/vaccinations', [VaccinationController::class, 'index']);
    Route::put('/babies/{baby}/vaccinations/settings', [VaccinationController::class, 'updateSettings']);
    Route::post('/babies/{baby}/vaccinations', [VaccinationController::class, 'store']);
    Route::put('/babies/{baby}/vaccinations/{vaccination}', [VaccinationController::class, 'update']);
    Route::delete('/babies/{baby}/vaccinations/{vaccination}', [VaccinationController::class, 'destroy']);

    Route::get('/babies/{baby}/checkups', [CheckupController::class, 'index']);
    Route::post('/babies/{baby}/checkups', [CheckupController::class, 'store']);
    Route::put('/babies/{baby}/checkups/{checkup}', [CheckupController::class, 'update']);
    Route::delete('/babies/{baby}/checkups/{checkup}', [CheckupController::class, 'destroy']);

    Route::get('/babies/{baby}/temperatures', [TemperatureController::class, 'index']);
    Route::post('/babies/{baby}/temperatures', [TemperatureController::class, 'store']);
    Route::put('/babies/{baby}/temperatures/{temperature}', [TemperatureController::class, 'update']);
    Route::delete('/babies/{baby}/temperatures/{temperature}', [TemperatureController::class, 'destroy']);

    Route::get('/babies/{baby}/growth-measurements', [GrowthMeasurementController::class, 'index']);
    Route::get('/babies/{baby}/growth-reference', [GrowthReferenceController::class, 'show']);
    Route::post('/babies/{baby}/growth-measurements', [GrowthMeasurementController::class, 'store']);
    Route::put('/babies/{baby}/growth-measurements/{growthMeasurement}', [GrowthMeasurementController::class, 'update']);
    Route::delete('/babies/{baby}/growth-measurements/{growthMeasurement}', [GrowthMeasurementController::class, 'destroy']);

    Route::get('/babies/{baby}/vitamin-d-schedule', [VitaminDScheduleController::class, 'show']);
    Route::put('/babies/{baby}/vitamin-d-schedule', [VitaminDScheduleController::class, 'upsert']);
    Route::get('/babies/{baby}/vitamin-d-doses', [VitaminDDoseController::class, 'index']);
    Route::put('/babies/{baby}/vitamin-d-doses', [VitaminDDoseController::class, 'upsert']);

    Route::get('/babies/{baby}/milestones', [MilestoneController::class, 'index']);
    Route::post('/babies/{baby}/milestones', [MilestoneController::class, 'store'])->middleware('throttle:20,1,milestone-store');
    // POST, not PUT: a multipart request carrying a replacement photo file
    // needs Laravel's method-spoofing (_method=PUT in the form body) to
    // reach a PUT route at all - PHP itself never parses a PUT request's
    // multipart body into $_FILES, only POST's. Simpler to just route the
    // edit as POST directly than to rely on every client remembering to
    // spoof it.
    Route::post('/babies/{baby}/milestones/{milestone}', [MilestoneController::class, 'update'])->middleware('throttle:20,1,milestone-update');
    Route::delete('/babies/{baby}/milestones/{milestone}', [MilestoneController::class, 'destroy']);
    Route::post('/babies/{baby}/milestones/{milestone}/like', [MilestoneController::class, 'toggleLike']);
});
