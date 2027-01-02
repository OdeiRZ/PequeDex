<?php

namespace App\Http\Requests\Contractions;

use App\Http\Requests\Concerns\AuthorizesBabyAccess;
use Illuminate\Foundation\Http\FormRequest;

class StoreContractionRequest extends FormRequest
{
    // Deliberately no ValidatesNotBeforeBirth here, unlike every other
    // Store*Request in this app - a contraction is logged precisely
    // *before* birth_date is set (that's the whole point of this
    // screen), so requiring after_or_equal:birth_date would be backwards.
    use AuthorizesBabyAccess;

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'client_uuid' => ['nullable', 'uuid'],
            // La hora de inicio la pone el móvil, el mismo reloj que pone la de fin. Sin
            // ella (una versión anterior de la app), el controlador usa la del servidor.
            'started_at' => ['required_with:ended_at', 'date', 'before_or_equal:'.now()->addMinute()->toDateTimeString()],
            // Apuntada sin conexión, puede llegar ya terminada.
            'ended_at' => ['nullable', 'date', 'after_or_equal:started_at', 'before_or_equal:'.now()->addMinute()->toDateTimeString()],
            'intensity' => ['sometimes', 'required', 'integer', 'between:0,2'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'started_at.date' => __('La hora de inicio no es una fecha válida.'),
            'started_at.before_or_equal' => __('La hora de inicio no puede ser posterior al momento actual.'),
            'ended_at.date' => __('La hora de fin no es una fecha válida.'),
            'ended_at.after_or_equal' => __('La hora de fin no puede ser anterior a la hora de inicio.'),
            'ended_at.before_or_equal' => __('La hora de fin no puede ser posterior al momento actual.'),
            'intensity.between' => __('La intensidad no es válida.'),
        ];
    }
}
