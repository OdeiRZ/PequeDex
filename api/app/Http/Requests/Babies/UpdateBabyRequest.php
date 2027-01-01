<?php

namespace App\Http\Requests\Babies;

use App\Enums\BabySex;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateBabyRequest extends FormRequest
{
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
            'name' => ['sometimes', 'nullable', 'string', 'max:255'],
            'due_date' => ['sometimes', 'nullable', 'date', 'after:1900-01-01', 'before_or_equal:+2 years'],
            // Hasta mañana: en UTC todavía puede ser "ayer" para quien registra un nacimiento de hoy.
            'birth_date' => ['sometimes', 'nullable', 'date', 'after:1900-01-01', 'before_or_equal:tomorrow'],
            'sex' => ['sometimes', 'nullable', Rule::enum(BabySex::class)],
            'water_broke_at' => ['sometimes', 'nullable', 'date'],
        ];
    }
}
