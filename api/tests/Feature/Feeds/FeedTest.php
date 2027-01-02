<?php

use App\Models\Baby;
use App\Models\Feed;
use App\Models\User;

function babyFor(User $user): Baby
{
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    return $baby;
}

it('creates a bottle feed', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $response = $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 120,
        'started_at' => '2026-08-30 10:00:00',
    ]);

    $response->assertCreated()
        ->assertJsonPath('data.type', 'biberon')
        ->assertJsonPath('data.amount_ml', 120)
        ->assertJsonPath('data.user_id', $user->id);
});

it('creates a breastfeed with a side and milk type', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'pecho',
        'side' => 'izquierdo',
        'milk_type' => 'calostro',
        'started_at' => '2026-08-30 10:00:00',
    ])->assertCreated()
        ->assertJsonPath('data.side', 'izquierdo')
        ->assertJsonPath('data.milk_type', 'calostro');
});

it('rejects a breastfeed with a milk_type, and a bottle feed with a milk_type', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'pecho',
        'side' => 'izquierdo',
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('milk_type');

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'milk_type' => 'leche',
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('milk_type');
});

it('rejects a breastfeed with an amount_ml, and a bottle feed with a side', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'pecho',
        'side' => 'izquierdo',
        'amount_ml' => 100,
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('amount_ml');

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'side' => 'izquierdo',
        'amount_ml' => 100,
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('side');
});

it('rejects a breastfeed with no side, and a bottle feed with no amount', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'pecho',
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('side');

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('amount_ml');
});

it('rejects a started_at before the baby was born', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['birth_date' => '2026-08-30']);
    $baby->users()->attach($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'started_at' => '2026-08-28 23:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('started_at');
});

it('accepts a log from just after local midnight on the birth day, which is still the day before in UTC', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['birth_date' => '2026-08-30']);
    $baby->users()->attach($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'started_at' => '2026-08-29T22:45:00Z',
    ])->assertCreated();
});

it('rejects an absurd amount_ml and overlong notes instead of failing with a 500', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 99999999999,
        'notes' => str_repeat('a', 2001),
        'started_at' => '2026-08-30 10:00:00',
    ])->assertUnprocessable()->assertJsonValidationErrors(['amount_ml', 'notes']);
});

it('accepts a started_at right on the birth date itself', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['birth_date' => '2026-08-30']);
    $baby->users()->attach($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'started_at' => '2026-08-30 00:00:01',
    ])->assertCreated();
});

it('rejects a started_at or ended_at in the future', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'started_at' => now()->addDay()->toDateTimeString(),
    ])->assertUnprocessable()->assertJsonValidationErrors('started_at');

    // pecho, no biberon - ended_at ahora solo aplica a tomas de pecho (ver
    // test de abajo), así que el biberón de antes habría disparado
    // *también* prohibited_unless, mezclando dos motivos de rechazo
    // distintos en un único assert.
    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'pecho',
        'side' => 'izquierdo',
        'milk_type' => 'leche',
        'started_at' => now()->subHour()->toDateTimeString(),
        'ended_at' => now()->addDay()->toDateTimeString(),
    ])->assertUnprocessable()->assertJsonValidationErrors('ended_at');
});

it('creates a breastfeed with a duration, and rejects a bottle feed with one', function () {
    $user = actingAsUser();
    $baby = babyFor($user);

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'pecho',
        'side' => 'ambos',
        'milk_type' => 'leche',
        'started_at' => '2026-08-30 10:00:00',
        'ended_at' => '2026-08-30 10:15:00',
    ])->assertCreated()
        ->assertJsonPath('data.ended_at', '2026-08-30T10:15:00.000000Z');

    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'started_at' => '2026-08-30 10:00:00',
        'ended_at' => '2026-08-30 10:15:00',
    ])->assertUnprocessable()->assertJsonValidationErrors('ended_at');
});

it('clears an existing duration when the update sends an explicit null', function () {
    // El frontend manda null, no omite la clave, precisamente para esto -
    // omitirla del todo dejaría el ended_at viejo sin tocar en la fila
    // (Laravel solo pisa las columnas presentes en el array validado).
    $user = actingAsUser();
    $baby = babyFor($user);
    $feed = Feed::factory()->for($baby)->for($user, 'loggedBy')->create([
        'type' => 'pecho',
        'side' => 'ambos',
        'milk_type' => 'leche',
        'started_at' => '2026-08-30 10:00:00',
        'ended_at' => '2026-08-30 10:15:00',
    ]);

    $this->putJson("/api/babies/{$baby->id}/feeds/{$feed->id}", [
        'type' => 'pecho',
        'side' => 'ambos',
        'milk_type' => 'leche',
        'started_at' => '2026-08-30 10:00:00',
        'ended_at' => null,
    ])->assertOk()->assertJsonPath('data.ended_at', null);

    expect($feed->refresh()->ended_at)->toBeNull();
});

it('lets a caregiver see and edit a feed logged by the other caregiver', function () {
    $owner = actingAsUser();
    $baby = babyFor($owner);
    $feed = Feed::factory()->for($baby)->for($owner, 'loggedBy')->create(['amount_ml' => 90]);

    $partner = User::factory()->create();
    $baby->users()->attach($partner);
    $this->actingAs($partner, 'sanctum');

    $this->getJson("/api/babies/{$baby->id}/feeds")
        ->assertOk()
        ->assertJsonCount(1, 'data')
        ->assertJsonPath('data.0.id', $feed->id);

    $this->putJson("/api/babies/{$baby->id}/feeds/{$feed->id}", [
        'type' => 'biberon',
        'amount_ml' => 150,
        'started_at' => '2026-08-30 10:00:00',
    ])->assertOk()->assertJsonPath('data.amount_ml', 150);

    expect($feed->refresh()->user_id)->toBe($owner->id); // el autor original no cambia al editarlo
});

it('deletes a feed', function () {
    $user = actingAsUser();
    $baby = babyFor($user);
    $feed = Feed::factory()->for($baby)->for($user, 'loggedBy')->create();

    $this->deleteJson("/api/babies/{$baby->id}/feeds/{$feed->id}")->assertNoContent();
    $this->assertDatabaseMissing('feeds', ['id' => $feed->id]);
});

it('rejects any access to feeds for a baby the user is not linked to', function () {
    actingAsUser();
    $other = User::factory()->create();
    $baby = babyFor($other);
    $feed = Feed::factory()->for($baby)->for($other, 'loggedBy')->create();

    $this->getJson("/api/babies/{$baby->id}/feeds")->assertForbidden();
    $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon', 'amount_ml' => 100, 'started_at' => '2026-08-30 10:00:00',
    ])->assertForbidden();
    $this->putJson("/api/babies/{$baby->id}/feeds/{$feed->id}", [
        'type' => 'biberon', 'amount_ml' => 100, 'started_at' => '2026-08-30 10:00:00',
    ])->assertForbidden();
    $this->deleteJson("/api/babies/{$baby->id}/feeds/{$feed->id}")->assertForbidden();
});

it('rejects an unauthorized user before validating, without leaking the birth_date in the error', function () {
    actingAsUser();
    $other = User::factory()->create();
    $baby = Baby::factory()->create(['birth_date' => '2026-01-01']);
    $baby->users()->attach($other);

    // A date before birth_date would normally 422 with the real
    // birth_date quoted in the message (ValidatesNotBeforeBirth) - here
    // it must never get that far: authorization has to fail first.
    $response = $this->postJson("/api/babies/{$baby->id}/feeds", [
        'type' => 'biberon',
        'amount_ml' => 100,
        'started_at' => '2025-01-01 00:00:00',
    ]);

    $response->assertForbidden();
    expect($response->getContent())->not->toContain('2026-01-01');
});

it('404s when the feed id does not belong to the given baby', function () {
    $user = actingAsUser();
    $baby = babyFor($user);
    $otherBaby = babyFor($user);
    $feed = Feed::factory()->for($otherBaby)->for($user, 'loggedBy')->create();

    $this->putJson("/api/babies/{$baby->id}/feeds/{$feed->id}", [
        'type' => 'biberon', 'amount_ml' => 100, 'started_at' => '2026-08-30 10:00:00',
    ])->assertNotFound();
});

it('clears what does not apply when a feed changes type', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    $feed = Feed::factory()->for($baby)->for($user, 'loggedBy')->create([
        'type' => 'biberon', 'side' => null, 'milk_type' => null, 'amount_ml' => 120, 'started_at' => '2026-08-30 08:00:00',
    ]);
    $url = "/api/babies/{$baby->id}/feeds/{$feed->id}";

    $this->putJson($url, ['type' => 'pecho', 'side' => 'derecho', 'milk_type' => 'leche', 'started_at' => '2026-08-30 08:00:00', 'ended_at' => '2026-08-30 08:20:00'])
        ->assertOk()
        ->assertJsonPath('data.amount_ml', null)
        ->assertJsonPath('data.ended_at', '2026-08-30T08:20:00.000000Z');

    $this->putJson($url, ['type' => 'biberon', 'amount_ml' => 90, 'started_at' => '2026-08-30 08:00:00'])
        ->assertOk()
        ->assertJsonPath('data.side', null)
        ->assertJsonPath('data.milk_type', null)
        ->assertJsonPath('data.ended_at', null)
        ->assertJsonPath('data.amount_ml', 90);
});
