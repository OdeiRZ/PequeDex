<?php

namespace App\Http\Requests\Feeds;

use App\Enums\FeedSide;
use App\Enums\FeedType;
use App\Enums\MilkType;
use App\Http\Requests\Concerns\AuthorizesBabyAccess;
use App\Http\Requests\Concerns\HasDateFieldMessages;
use App\Http\Requests\Concerns\ValidatesNotBeforeBirth;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreFeedRequest extends FormRequest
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
            // Identificador generado en el móvil para el registro sin
            // conexión (ver App\Http\Controllers\Concerns\CreatesIdempotently).
            'client_uuid' => ['nullable', 'uuid'],
            'type' => ['required', Rule::enum(FeedType::class)],
            // side/amount_ml are each required for exactly one FeedType
            // and prohibited for every other one - a bottle feed has no
            // side, a breastfeed has no ml amount.
            'side' => ['required_if:type,'.FeedType::Pecho->value, 'prohibited_unless:type,'.FeedType::Pecho->value, Rule::enum(FeedSide::class)],
            'milk_type' => ['required_if:type,'.FeedType::Pecho->value, 'prohibited_unless:type,'.FeedType::Pecho->value, Rule::enum(MilkType::class)],
            'amount_ml' => ['required_if:type,'.FeedType::Biberon->value, 'prohibited_unless:type,'.FeedType::Biberon->value, 'integer', 'min:1', 'max:2000'],
            'started_at' => ['required', 'date', 'before_or_equal:'.now()->addMinute()->toDateTimeString(), ...$this->notBeforeBirthRule(true)],
            // Duración de la toma (frontend: selector de minutos
            // estándar sobre un pecho, convertido a started_at+minutos) -
            // mismo patrón prohibited_unless que side/milk_type, solo
            // tiene sentido para un pecho.
            'ended_at' => ['nullable', 'date', 'prohibited_unless:type,'.FeedType::Pecho->value, 'after:started_at', 'before_or_equal:'.now()->addMinute()->toDateTimeString()],
            'notes' => ['nullable', 'string', 'max:2000'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'type.required' => __('Selecciona el tipo de toma.'),
            'side.required_if' => __('Selecciona el lado.'),
            'side.prohibited_unless' => __('El lado solo aplica a las tomas de pecho.'),
            'milk_type.required_if' => __('Selecciona si es calostro o leche.'),
            'milk_type.prohibited_unless' => __('El tipo de leche solo aplica a las tomas de pecho.'),
            'amount_ml.required_if' => __('Indica la cantidad en ml.'),
            'amount_ml.prohibited_unless' => __('La cantidad en ml solo aplica a las tomas de biberón.'),
            'amount_ml.min' => __('La cantidad debe ser de al menos 1 ml.'),
            ...$this->dateFieldMessages('started_at', 'la hora de inicio'),
            'ended_at.date' => __('La hora de fin no es una fecha válida.'),
            'ended_at.prohibited_unless' => __('La duración solo aplica a las tomas de pecho.'),
            'ended_at.after' => __('La hora de fin debe ser posterior a la hora de inicio.'),
            'ended_at.before_or_equal' => __('La hora de fin no puede ser posterior al momento actual.'),
        ];
    }
}
