<?php

namespace App\Http\Requests\Milestones;

use App\Enums\MilestoneCategory;
use App\Http\Requests\Concerns\AuthorizesBabyAccess;
use App\Http\Requests\Concerns\HasDateFieldMessages;
use App\Http\Requests\Concerns\ValidatesNotBeforeBirth;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateMilestoneRequest extends FormRequest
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
            'achieved_at' => ['required', 'date', 'before_or_equal:'.now()->addMinute()->toDateTimeString(), ...$this->notBeforeBirthRule()],
            'title' => ['required', 'string', 'max:255'],
            'category' => ['nullable', Rule::enum(MilestoneCategory::class)],
            'description' => ['nullable', 'string', 'max:2000'],
            'photo' => ['nullable', 'image', 'max:8192'],
            // Explicit removal, distinct from "no new file chosen" (which
            // leaves the existing photo untouched) - a plain multipart
            // request can't otherwise say "clear this field".
            'remove_photo' => ['sometimes', 'boolean'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            ...$this->dateFieldMessages('achieved_at', 'la fecha del hito'),
            'title.required' => __('Indica un título para el hito.'),
            'title.max' => __('El título es demasiado largo (máximo 255 caracteres).'),
            'photo.image' => __('El archivo debe ser una imagen.'),
            'photo.max' => __('La foto no puede superar los 8 MB.'),
        ];
    }
}
