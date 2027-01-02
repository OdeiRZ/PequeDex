<?php

namespace App\Http\Requests\Babies;

use App\Enums\BabySex;
use App\Http\Requests\Concerns\HasDateFieldMessages;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreBabyRequest extends FormRequest
{
    use HasDateFieldMessages;

    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'name' => ['nullable', 'string', 'max:255'],
            'due_date' => ['nullable', 'date', 'after:1900-01-01', 'before_or_equal:+2 years'],
            // Hasta mañana: en UTC todavía puede ser "ayer" para quien registra un nacimiento de hoy.
            'birth_date' => ['nullable', 'date', 'after:1900-01-01', 'before_or_equal:tomorrow'],
            // Optional even at creation time - not every family knows or
            // wants to say it yet. Growth percentiles just aren't shown
            // until it's set (see WhoGrowthStandards).
            'sex' => ['nullable', Rule::enum(BabySex::class)],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return $this->outOfRangeMessages('due_date', 'birth_date');
    }
}
