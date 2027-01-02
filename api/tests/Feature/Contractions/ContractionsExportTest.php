<?php

use App\Http\Controllers\Contractions\ContractionsExportController;
use App\Models\Baby;
use App\Models\Contraction;
use App\Models\User;
use Carbon\CarbonImmutable;

it('exports contractions as a PDF', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:13:00',
        'ended_at' => '2026-09-16 15:13:33',
    ]);

    $response = $this->get("/api/babies/{$baby->id}/contractions/export");

    $response->assertOk();
    expect($response->headers->get('Content-Type'))->toContain('application/pdf');
});

it('rejects exporting contractions for a baby the user is not linked to', function () {
    actingAsUser();
    $other = User::factory()->create();
    $baby = Baby::factory()->create();
    $baby->users()->attach($other);

    $this->get("/api/babies/{$baby->id}/contractions/export")->assertForbidden();
});

/**
 * The rest of these test buildViewData() directly - the array the Blade
 * view is built from - rather than scraping text out of the rendered
 * PDF's compressed content streams, which barryvdh/laravel-dompdf
 * doesn't expose as plain searchable text.
 */
it('numbers rows from the oldest (1) to the newest, newest-first in the groups', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:00:00',
        'ended_at' => '2026-09-16 15:00:20',
    ]);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:10:00',
        'ended_at' => '2026-09-16 15:10:15',
    ]);

    $data = app(ContractionsExportController::class)->buildViewData($baby);

    $rows = $data['groups']->flatten(1);
    expect($rows)->toHaveCount(2);
    expect($rows[0]['number'])->toBe(2)
        ->and($rows[0]['started_at']->format('H:i'))->toBe('15:10')
        ->and($rows[1]['number'])->toBe(1)
        ->and($rows[1]['started_at']->format('H:i'))->toBe('15:00');
});

it('computes average duration and interval, excluding gaps over 60 minutes from the average', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create();
    $baby->users()->attach($user);
    // 10s and 20s duration -> average 15s. Interval between them is
    // 5 minutes; a third contraction 2 hours later creates a second
    // interval that must not pull the average toward it.
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:00:00',
        'ended_at' => '2026-09-16 15:00:10',
    ]);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:05:00',
        'ended_at' => '2026-09-16 15:05:20',
    ]);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 17:05:00',
        'ended_at' => '2026-09-16 17:05:10',
    ]);

    $data = app(ContractionsExportController::class)->buildViewData($baby);

    expect($data['totalContractions'])->toBe(3);
    expect($data['avgDuration'])->toBe('00:13'); // (10+20+10)/3 = 13.33 -> 13
    expect($data['avgInterval'])->toBe('04:50'); // gap from the first contraction's end (15:00:10) to the second's start (15:05:00) - only this one counts

    $rows = $data['groups']->flatten(1);
    expect($rows[0]['interval'])->toBe('> 60 min'); // the 2h gap, printed but not averaged
});

it('places the water-break marker at its own chronological position among the rows', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['water_broke_at' => '2026-09-16 15:05:00']);
    $baby->users()->attach($user);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:00:00',
        'ended_at' => '2026-09-16 15:00:10',
    ]);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:10:00',
        'ended_at' => '2026-09-16 15:10:10',
    ]);

    $data = app(ContractionsExportController::class)->buildViewData($baby);

    $types = $data['groups']->flatten(1)->pluck('type')->all();
    expect($types)->toBe(['contraction', 'water', 'contraction']);

    $waterRow = $data['groups']->flatten(1)->firstWhere('type', 'water');
    expect($waterRow['at']->format('H:i'))->toBe('15:05');
});

it('omits the water-break marker entirely when the bag has not broken', function () {
    $user = actingAsUser();
    $baby = Baby::factory()->create(['water_broke_at' => null]);
    $baby->users()->attach($user);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 15:00:00',
    ]);

    $data = app(ContractionsExportController::class)->buildViewData($baby);

    expect($data['groups']->flatten(1)->pluck('type')->all())->toBe(['contraction']);
});

it('builds the PDF age in the timezone sent by the app', function () {
    $this->travelTo(CarbonImmutable::parse('2026-10-06 23:30:00', 'UTC'));
    $user = actingAsUser();
    $baby = Baby::factory()->create(['birth_date' => '2026-08-07']);
    $baby->users()->attach($user);

    $utc = app(ContractionsExportController::class)->buildViewData($baby, 'UTC');
    $madrid = app(ContractionsExportController::class)->buildViewData($baby, 'Europe/Madrid');

    expect($utc['babyAge']['unit'])->toBe('semanas y 4 días')->and($madrid['babyAge']['unit'])->toBe('meses');
    $this->get("/api/babies/{$baby->id}/contractions/export?tz=Europe/Madrid")->assertOk();
});

// El servidor trabaja en UTC: en el PDF que se enseña en el hospital todas las horas salían una o dos atrasadas.
it('prints the times, and groups by day, in the time zone of whoever asks for it', function () {
    $this->travelTo('2026-09-16 23:30:00');
    $user = actingAsUser();
    $baby = Baby::factory()->create(['water_broke_at' => '2026-09-16 21:30:00']);
    $baby->users()->attach($user);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->create([
        'started_at' => '2026-09-16 22:30:00',
        'ended_at' => '2026-09-16 22:31:00',
    ]);

    $data = app(ContractionsExportController::class)->buildViewData($baby->fresh(), 'Europe/Madrid');

    expect($data['groups']->keys()->all())->toBe(['17 de septiembre de 2026', '16 de septiembre de 2026'])
        ->and($data['groups']->first()[0]['started_at']->format('H:i'))->toBe('00:30')
        ->and($data['groups']->last()[0]['at']->format('H:i'))->toBe('23:30')
        ->and($data['generatedAt']->format('d H:i'))->toBe('17 01:30');

    $html = view('pdf.contractions', $data)->render();
    expect($html)->toContain('00:30')->toContain('00:31')->not->toContain('22:30');
});

it('writes the contractions PDF in the language the app is in', function () {
    $this->travelTo('2026-09-16 23:30:00');
    $user = actingAsUser();
    $baby = Baby::factory()->create(['name' => 'Ana', 'birth_date' => null, 'due_date' => '2026-09-20', 'water_broke_at' => '2026-09-16 21:30:00']);
    $baby->users()->attach($user);
    Contraction::factory()->for($baby)->for($user, 'loggedBy')->count(2)->sequence(
        ['started_at' => '2026-09-16 22:20:00', 'ended_at' => '2026-09-16 22:21:00'],
        ['started_at' => '2026-09-16 22:30:00', 'ended_at' => '2026-09-16 22:31:00'],
    )->create();

    app()->setLocale('en');
    $html = view('pdf.contractions', app(ContractionsExportController::class)->buildViewData($baby->fresh(), 'UTC'))->render();
    $text = strip_tags(preg_replace('/<style.*?<\/style>/s', '', $html));

    expect($text)->toContain('Due date: 20 September 2026')
        ->toContain('Water breaking')
        ->toContain('16 September, 22:30')
        ->toContain('Interval:')
        ->and(preg_match('/[áéíóúñ¿¡]|\b(de|el|la|contracciones|intervalo|fecha)\b/iu', $text))->toBe(0);
});
