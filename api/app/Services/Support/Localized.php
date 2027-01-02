<?php

namespace App\Services\Support;

use Carbon\CarbonInterface;

/**
 * Fechas y números escritos en el idioma de quien llama (el que fija
 * `SetLocaleFromRequest`). Los usan los PDF; los textos van con `__()`.
 */
class Localized
{
    /** "10 de agosto de 2026" / "10 August 2026", con la hora si se pide. */
    public static function longDate(CarbonInterface $date, bool $withTime = false): string
    {
        return $date->translatedFormat((self::isSpanish() ? 'j \d\e F \d\e Y' : 'j F Y').($withTime ? ', H:i' : ''));
    }

    /** "10 de agosto" / "10 August", con la hora si se pide. */
    public static function dayAndMonth(CarbonInterface $date, bool $withTime = false): string
    {
        return $date->translatedFormat((self::isSpanish() ? 'j \d\e F' : 'j F').($withTime ? ', H:i' : ''));
    }

    /** "3,5" / "3.5", sin separador de miles: las cifras de la app no llegan a eso. */
    public static function number(float|int $value, int $decimals = 1): string
    {
        return number_format((float) $value, $decimals, self::isSpanish() ? ',' : '.', '');
    }

    private static function isSpanish(): bool
    {
        return app()->getLocale() === 'es';
    }
}
