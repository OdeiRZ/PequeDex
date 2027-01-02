<?php

namespace App\Http\Requests\Concerns;

/**
 * Shared by every Store/Update request with a "when did this happen"
 * field - without this, a failed `before_or_equal`/`after_or_equal` rule
 * falls back to Laravel's generic translator, which (for `after_or_equal`
 * comparing to another field, as `notBeforeBirthRule()` does) resolves
 * the compared value through the `attributes` map too - "no es una fecha
 * posterior o igual a fecha" reads as broken English translated
 * literally, not a real sentence a caregiver would understand. `$label`
 * is the field's name as it appears mid-sentence, articled and
 * lowercase ("la hora de inicio", "la fecha de la medida"), so it slots
 * into each message directly.
 *
 * Los textos se traducen con `lang/en.json` (la clave es el propio texto en
 * español): tanto la frase como el `$label`, que se traduce aparte y entra
 * en `:label`/`:Label` (con mayúscula inicial) de la frase.
 */
trait HasDateFieldMessages
{
    /**
     * @return array<string, string>
     */
    protected function dateFieldMessages(string $field, string $label): array
    {
        $replace = ['label' => __($label)];

        return [
            "{$field}.required" => __('Indica :label.', $replace),
            "{$field}.date" => __(':Label no es una fecha válida.', $replace),
            "{$field}.before_or_equal" => __(':Label no puede ser posterior al momento actual.', $replace),
            "{$field}.after_or_equal" => __(':Label no puede ser anterior al nacimiento del bebé.', $replace),
        ];
    }

    /**
     * Una fecha que puede ser futura (una cita, una vacuna prevista), pero no cualquiera:
     * un año mal tecleado (20027, 0207) se guardaba y descolocaba listas y avisos.
     *
     * @return list<string>
     */
    protected function plannedDateRules(): array
    {
        return ['date', 'after:1900-01-01', 'before_or_equal:+30 years'];
    }

    /**
     * @return array<string, string>
     */
    protected function outOfRangeMessages(string ...$fields): array
    {
        $message = __('Revisa la fecha: no parece correcta.');

        return collect($fields)
            ->flatMap(fn (string $field) => ["{$field}.after" => $message, "{$field}.before_or_equal" => $message])
            ->all();
    }
}
