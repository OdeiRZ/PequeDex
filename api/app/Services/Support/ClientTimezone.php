<?php

namespace App\Services\Support;

/**
 * La zona horaria que manda el navegador (`tz`). El servidor trabaja en UTC: sin ella no
 * sabe dónde empieza y acaba el día de quien pregunta. Una desconocida o ausente se
 * trata como UTC en vez de dar error.
 */
class ClientTimezone
{
    public static function resolve(mixed $timezone): string
    {
        return is_string($timezone) && in_array($timezone, timezone_identifiers_list(), true)
            ? $timezone
            : 'UTC';
    }
}
