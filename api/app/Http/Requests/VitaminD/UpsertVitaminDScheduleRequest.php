<?php

namespace App\Http\Requests\VitaminD;

use App\Http\Requests\Concerns\AuthorizesBabyAccess;
use App\Http\Requests\Concerns\HasDateFieldMessages;
use Illuminate\Foundation\Http\FormRequest;

class UpsertVitaminDScheduleRequest extends FormRequest
{
    use AuthorizesBabyAccess;
    use HasDateFieldMessages;

    /**
     * No before_or_equal:today / after_or_equal:today restrictions on
     * either date - the pediatrician's own instruction may already
     * predate the moment the caregiver gets around to turning this on
     * in the app, or may have already ended (editing a finished pauta).
     *
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'enabled' => ['required', 'boolean'],
            'start_date' => ['required', ...$this->plannedDateRules()],
            'end_date' => ['required', ...$this->plannedDateRules(), 'after_or_equal:start_date'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            ...$this->outOfRangeMessages('start_date', 'end_date'),
            'start_date.required' => __('Indica la fecha de inicio.'),
            'start_date.date' => __('La fecha de inicio no es una fecha válida.'),
            'end_date.required' => __('Indica la fecha de fin.'),
            'end_date.date' => __('La fecha de fin no es una fecha válida.'),
            'end_date.after_or_equal' => __('La fecha de fin no puede ser anterior a la de inicio.'),
        ];
    }
}
