<?php

use App\Enums\BabySex;
use App\Models\Baby;
use App\Models\Milestone;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;

it('creates a baby, attaching the creator as its first caregiver', function () {
    $user = actingAsUser();

    $response = $this->postJson('/api/babies', ['name' => 'Peque', 'due_date' => '2026-09-15']);

    $response->assertCreated()
        ->assertJsonPath('data.name', 'Peque')
        ->assertJsonPath('data.due_date', '2026-09-15')
        ->assertJsonStructure(['data' => ['id', 'invite_code']]);

    $baby = Baby::firstOrFail();
    expect($baby->users->pluck('id'))->toEqual(collect([$user->id]));
    expect($baby->invite_code)->not->toBeEmpty();
});

it('creates a baby with a sex', function () {
    actingAsUser();

    $this->postJson('/api/babies', ['sex' => 'nina'])
        ->assertCreated()
        ->assertJsonPath('data.sex', 'nina');
});

it('allows creating a baby with no name or due date yet', function () {
    actingAsUser();

    $this->postJson('/api/babies', [])
        ->assertCreated()
        ->assertJsonPath('data.name', null)
        ->assertJsonPath('data.due_date', null);
});

it('rate-limits repeated baby creation, a security audit finding', function () {
    actingAsUser();

    foreach (range(1, 10) as $i) {
        $this->postJson('/api/babies', ['name' => "Peque {$i}"])->assertCreated();
    }

    $this->postJson('/api/babies', ['name' => 'Peque 11'])->assertTooManyRequests();
});

it('lets a caregiver leave a baby that has another caregiver', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach([$user->id, User::factory()->create()->id]);

    $this->deleteJson("/api/babies/{$baby->id}/leave")->assertNoContent();

    expect($baby->users()->count())->toBe(1);
    expect($baby->users->pluck('id'))->not->toContain($user->id);
});

it('rejects leaving a baby the user is not linked to', function () {
    actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach(User::factory()->create());

    $this->deleteJson("/api/babies/{$baby->id}/leave")->assertForbidden();
});

it('blocks leaving a baby as its only remaining caregiver', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    $this->deleteJson("/api/babies/{$baby->id}/leave")
        ->assertUnprocessable()
        ->assertJsonPath('message', 'Eres el único cuidador de este bebé. Invita a alguien más antes de dejar de cuidarlo.');

    expect($baby->users()->count())->toBe(1);
});

it('lists only the authenticated user\'s own babies', function () {
    $user = actingAsUser();
    $mine = Baby::factory()->create();
    $mine->users()->attach($user);
    Baby::factory()->create(); // de otro usuario

    $response = $this->getJson('/api/babies');

    $response->assertOk()->assertJsonCount(1, 'data')->assertJsonPath('data.0.id', $mine->id);
});

it('lists the babies in the order the user got linked to them, not in table order', function () {
    $user = actingAsUser();
    // El de id más bajo se vinculó DESPUÉS: el orden no puede salir del id ni del orden físico.
    $linkedSecond = Baby::factory()->create();
    $linkedFirst = Baby::factory()->create();
    $linkedSecond->users()->attach($user, ['created_at' => '2026-09-29 21:19:43', 'updated_at' => '2026-09-29 21:19:43']);
    $linkedFirst->users()->attach($user, ['created_at' => '2026-08-30 12:05:03', 'updated_at' => '2026-08-30 12:05:03']);

    $this->getJson('/api/babies')
        ->assertOk()
        ->assertJsonPath('data.0.id', $linkedFirst->id)
        ->assertJsonPath('data.1.id', $linkedSecond->id);
});

it('joins a baby using its invite code', function () {
    $owner = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($owner);

    $joiner = User::factory()->create();
    $this->actingAs($joiner, 'sanctum');

    $response = $this->postJson('/api/babies/join', ['invite_code' => $baby->invite_code])
        ->assertOk()
        ->assertJsonPath('data.id', $baby->id);

    // The response itself doesn't include caregiver profiles (no other
    // Baby endpoint does either, and the frontend doesn't read them) -
    // the actual join is verified against the DB below. This also
    // guards against a stale pre-join `users` leaking back in: it was
    // already lazy-loaded by an earlier check in the controller, before
    // attach() ran, so it must be explicitly kept out of the response.
    $response->assertJsonMissingPath('data.users');

    expect($baby->refresh()->users->pluck('id')->sort()->values())
        ->toEqual(collect([$owner->id, $joiner->id])->sort()->values());
});

it('rejects joining with an invite code that does not exist', function () {
    actingAsUser();

    $this->postJson('/api/babies/join', ['invite_code' => 'NOPE0000'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('invite_code');
});

it('does not duplicate the pivot when joining a baby already joined', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    $this->postJson('/api/babies/join', ['invite_code' => $baby->invite_code])->assertOk();

    expect($baby->users()->count())->toBe(1);
});

it('lets a linked caregiver view the baby', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    $this->getJson("/api/babies/{$baby->id}")->assertOk()->assertJsonPath('data.id', $baby->id);
});

it('rejects viewing a baby the user is not linked to', function () {
    actingAsUser();
    $baby = Baby::factory()->create();

    $this->getJson("/api/babies/{$baby->id}")->assertForbidden();
});

it('lets a linked caregiver update sex and birth date', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['sex' => null, 'birth_date' => null]);
    $baby->users()->attach($user);

    $response = $this->putJson("/api/babies/{$baby->id}", [
        'sex' => 'nina',
        'birth_date' => '2026-09-07',
    ]);

    $response->assertOk()
        ->assertJsonPath('data.sex', 'nina')
        ->assertJsonPath('data.birth_date', '2026-09-07');

    expect($baby->refresh()->sex)->toBe(BabySex::Nina);
});

it('sets, edits and resets water_broke_at', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['water_broke_at' => null]);
    $baby->users()->attach($user);

    $this->putJson("/api/babies/{$baby->id}", ['water_broke_at' => '2026-09-20 17:24:00'])
        ->assertOk()
        ->assertJsonPath('data.water_broke_at', '2026-09-20T17:24:00.000000Z');

    $this->putJson("/api/babies/{$baby->id}", ['water_broke_at' => '2026-09-20 18:00:00'])
        ->assertOk()
        ->assertJsonPath('data.water_broke_at', '2026-09-20T18:00:00.000000Z');

    $this->putJson("/api/babies/{$baby->id}", ['water_broke_at' => null])
        ->assertOk()
        ->assertJsonPath('data.water_broke_at', null);

    expect($baby->refresh()->water_broke_at)->toBeNull();
});

it('rejects updating a baby the user is not linked to', function () {
    actingAsUser();
    $baby = Baby::factory()->create();

    $this->putJson("/api/babies/{$baby->id}", ['sex' => 'nino'])->assertForbidden();
});

it('rejects an invalid sex value when updating a baby', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    $this->putJson("/api/babies/{$baby->id}", ['sex' => 'no-existe'])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('sex');
});

it('lets a linked caregiver regenerate the invite code', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    $originalCode = $baby->invite_code;

    $response = $this->postJson("/api/babies/{$baby->id}/invite-code");

    $response->assertOk();
    expect($response->json('data.invite_code'))->not->toBe($originalCode);
});

it('rejects regenerating the invite code for a baby the user is not linked to', function () {
    actingAsUser();
    $baby = Baby::factory()->create();

    $this->postJson("/api/babies/{$baby->id}/invite-code")->assertForbidden();
});

it('invalidates the old invite code immediately once regenerated', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    $originalCode = $baby->invite_code;

    $this->postJson("/api/babies/{$baby->id}/invite-code")->assertOk();

    $joiner = User::factory()->create();
    $this->actingAs($joiner, 'sanctum');

    $this->postJson('/api/babies/join', ['invite_code' => $originalCode])
        ->assertUnprocessable()
        ->assertJsonValidationErrors('invite_code');
});

it('deletes a baby as its only remaining caregiver', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    $this->deleteJson("/api/babies/{$baby->id}")->assertNoContent();

    expect(Baby::find($baby->id))->toBeNull();
});

it('deletes the milestone photo files when the baby that owns them is deleted', function () {
    Storage::fake('public');

    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    $path = UploadedFile::fake()->image('photo.jpg')->store("milestones/{$baby->id}", 'public');
    Milestone::factory()->for($baby)->for($user, 'loggedBy')->create(['photo_path' => $path]);

    $this->deleteJson("/api/babies/{$baby->id}")->assertNoContent();

    Storage::disk('public')->assertMissing($path);
});

it('blocks deleting a baby that has more than one caregiver', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach([$user->id, User::factory()->create()->id]);

    $this->deleteJson("/api/babies/{$baby->id}")
        ->assertUnprocessable()
        ->assertJsonPath('message', 'Este bebé tiene más de un cuidador. Solo se puede eliminar cuando eres el único cuidador - si no, usa "Dejar de cuidar al bebé".');

    expect(Baby::find($baby->id))->not->toBeNull();
});

it('rejects deleting a baby the user is not linked to', function () {
    actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach(User::factory()->create());

    $this->deleteJson("/api/babies/{$baby->id}")->assertForbidden();

    expect(Baby::find($baby->id))->not->toBeNull();
});

it('accepts the invite code in lowercase, with spaces or with dashes', function (callable $write) {
    $baby = Baby::factory()->create();
    $baby->users()->attach(User::factory()->create());
    $joiner = actingAsUser();

    $this->postJson('/api/babies/join', ['invite_code' => $write($baby->invite_code)])->assertOk();

    expect($baby->users()->whereKey($joiner->id)->exists())->toBeTrue();
})->with([
    'minúsculas' => [fn (string $code) => strtolower($code)],
    'con espacios' => [fn (string $code) => ' '.chunk_split($code, 4, ' ')],
    'con guion' => [fn (string $code) => substr($code, 0, 4).'-'.substr($code, 4)],
]);

it('rejects impossible birth and due dates', function (string $field, string $date) {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);

    $this->putJson("/api/babies/{$baby->id}", [$field => $date])->assertJsonValidationErrorFor($field);
})->with([
    ['birth_date', '9999-12-31'],
    ['birth_date', '1800-01-01'],
    ['due_date', '9999-12-31'],
]);

it('does not accept that the waters will break in the future', function () {
    $user = User::factory()->create();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    $this->actingAs($user, 'sanctum');

    $this->putJson("/api/babies/{$baby->id}", ['water_broke_at' => now()->addHour()->toIso8601String()])
        ->assertJsonPath('errors.water_broke_at.0', 'La hora no puede ser posterior al momento actual.');
    $this->putJson("/api/babies/{$baby->id}", ['water_broke_at' => now()->subHour()->toIso8601String()])
        ->assertOk();
    $this->putJson("/api/babies/{$baby->id}", ['water_broke_at' => null])->assertOk();
});
