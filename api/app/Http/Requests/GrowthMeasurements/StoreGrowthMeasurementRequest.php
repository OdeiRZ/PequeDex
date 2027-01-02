<?php

namespace App\Http\Requests\GrowthMeasurements;

use App\Http\Requests\Concerns\AuthorizesBabyAccess;
use App\Http\Requests\Concerns\HasDateFieldMessages;
use App\Http\Requests\Concerns\ValidatesNotBeforeBirth;
use Illuminate\Foundation\Http\FormRequest;

class StoreGrowthMeasurementRequest extends FormRequest
{
    use AuthorizesBabyAccess;
    use HasDateFieldMessages;
    use ValidatesNotBeforeBirth;

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'measured_at' => ['required', 'date', 'before_or_equal:'.now()->addMinute()->toDateTimeString(), ...$this->notBeforeBirthRule()],
            // At least one of the three - a measurement recording nothing
            // isn't worth a row.
            'weight_grams' => ['required_without_all:height_cm,head_circumference_cm', 'nullable', 'integer', 'min:1', 'max:30000'],
            'height_cm' => ['required_without_all:weight_grams,head_circumference_cm', 'nullable', 'numeric', 'min:1', 'max:150'],
            'head_circumference_cm' => ['required_without_all:weight_grams,height_cm', 'nullable', 'numeric', 'min:1', 'max:80'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        $needOne = __('Introduce al menos el peso, la altura o el perímetro craneal.');

        return [
            ...$this->dateFieldMessages('measured_at', 'la fecha de la medida'),
            'weight_grams.required_without_all' => $needOne,
            'height_cm.required_without_all' => $needOne,
            'head_circumference_cm.required_without_all' => $needOne,
            'weight_grams.min' => __('El peso debe ser mayor que 0.'),
            'height_cm.min' => __('La altura debe ser mayor que 0.'),
            'head_circumference_cm.min' => __('El perímetro craneal debe ser mayor que 0.'),
            'weight_grams.max' => __('El peso no puede pasar de 30 kg.'),
            'height_cm.max' => __('La altura no puede pasar de 150 cm.'),
            'head_circumference_cm.max' => __('El perímetro craneal no puede pasar de 80 cm.'),
        ];
    }
}
