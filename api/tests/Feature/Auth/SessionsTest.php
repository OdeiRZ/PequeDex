<?php

use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;

/** Una petición con un token de verdad, sin el usuario que deja resuelto la anterior. */
function withSessionOf(string $token)
{
    Auth::forgetGuards();

    return test()->withToken($token);
}

it('remembers the device each session was opened from', function () {
    $user = User::factory()->create(['password' => Hash::make('contraseña-larga')]);
    $credentials = ['email' => $user->email, 'password' => 'contraseña-larga'];

    $this->postJson('/api/login', [...$credentials, 'device_name' => 'Chrome · Android'])->assertOk();
    // Una versión anterior de la app, guardada en el móvil, no lo manda.
    $this->postJson('/api/login', $credentials)->assertOk();
    $this->postJson('/api/login', [...$credentials, 'device_name' => str_repeat('a', 256)])
        ->assertJsonValidationErrors('device_name');
    expect($user->tokens()->pluck('name')->all())->toBe(['Chrome · Android', 'PequeDex']);

    $this->postJson('/api/register', [
        'name' => 'Ana',
        'email' => 'ana@example.com',
        'password' => 'contraseña-larga',
        'password_confirmation' => 'contraseña-larga',
        'device_name' => 'Safari · iPhone',
    ])->assertCreated();
    expect(User::where('email', 'ana@example.com')->sole()->tokens()->pluck('name')->all())
        ->toBe(['Safari · iPhone']);
});

it('lists the devices with an open session, most recently used first', function () {
    $user = User::factory()->create();
    $user->createToken('Chrome · Android')->accessToken
        ->forceFill(['last_used_at' => now()->subDay()])->save();
    $user->createToken('PequeDex')->accessToken
        ->forceFill(['last_used_at' => now()->subDays(2)])->save();
    $user->createToken('Caducada')->accessToken
        ->forceFill(['created_at' => now()->subYear()])->save();
    User::factory()->create()->createToken('De otra persona');
    $current = $user->createToken('Firefox · Windows')->plainTextToken;

    $response = withSessionOf($current)->getJson('/api/user/sessions')
        ->assertOk()
        ->assertJsonCount(3, 'data')
        ->assertJsonPath('data.0.device_name', 'Firefox · Windows')
        ->assertJsonPath('data.0.current', true)
        ->assertJsonPath('data.1.device_name', 'Chrome · Android')
        ->assertJsonPath('data.1.current', false)
        ->assertJsonPath('data.2.device_name', null);

    expect(array_keys($response->json('data.0')))->toBe(['id', 'device_name', 'last_used_at', 'current']);
});

it('closes one session, which stops working', function () {
    $user = User::factory()->create();
    $lost = $user->createToken('Móvil perdido');
    $current = $user->createToken('Este')->plainTextToken;

    withSessionOf($current)->deleteJson("/api/user/sessions/{$lost->accessToken->id}")->assertNoContent();

    withSessionOf($lost->plainTextToken)->getJson('/api/user')->assertUnauthorized();
    withSessionOf($current)->getJson('/api/user')->assertOk();
});

it('closes every session but the one asking', function () {
    $user = User::factory()->create();
    $user->createToken('Uno');
    $user->createToken('Dos');
    $current = $user->createToken('Este')->plainTextToken;
    $stranger = User::factory()->create();
    $stranger->createToken('De otra persona');

    withSessionOf($current)->deleteJson('/api/user/sessions')->assertNoContent();

    expect($user->tokens()->pluck('name')->all())->toBe(['Este'])
        ->and($stranger->tokens()->count())->toBe(1);
});

it('never closes, or admits to knowing, someone else\'s session', function () {
    $other = User::factory()->create()->createToken('De otra persona')->accessToken;
    $current = User::factory()->create()->createToken('Este')->plainTextToken;

    withSessionOf($current)->deleteJson("/api/user/sessions/{$other->id}")->assertNotFound();
    withSessionOf($current)->deleteJson('/api/user/sessions/999999')->assertNotFound();
    withSessionOf($current)->deleteJson('/api/user/sessions/99999999999999999999')->assertNotFound();

    expect($other->fresh())->not->toBeNull();
});
