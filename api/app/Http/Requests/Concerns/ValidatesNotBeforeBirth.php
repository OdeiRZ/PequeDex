<?php

namespace App\Http\Requests\Concerns;

/**
 * Shared by every Store/Update request that logs something dated - a
 * feed, a diaper change, a growth measurement... none of that makes
 * sense before the baby was actually born. Empty when the baby has no
 * birth_date yet: sex/birth_date are both optional, so there may be
 * nothing to compare against.
 *
 * For instants (`$utcTimestamp`: feeds, sleeps, diapers, temperatures) the comparison
 * allows one day of slack; plain dates (growth, milestones, vaccines) compare exactly.
 * birth_date is a local date while the
 * timestamps arrive in UTC, so a log from just after local midnight on the birth
 * day is still the day before in UTC.
 */
trait ValidatesNotBeforeBirth
{
    /**
     * @return array<int, string>
     */
    protected function notBeforeBirthRule(bool $utcTimestamp = false): array
    {
        $birthDate = $this->route('baby')?->birth_date;

        return $birthDate ? ['after_or_equal:'.($utcTimestamp ? $birthDate->copy()->subDay() : $birthDate)->toDateString()] : [];
    }
}
