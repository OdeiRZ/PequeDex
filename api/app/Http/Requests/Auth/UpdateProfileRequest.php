<?php

namespace App\Http\Requests\Auth;

use App\Http\Requests\Concerns\NormalizesEmail;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateProfileRequest extends FormRequest
{
    use NormalizesEmail;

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
            'name' => ['required', 'string', 'max:255'],
            'email' => [
                'required', 'string', 'email', 'max:255',
                Rule::unique('users', 'email')->ignore($this->user()->id),
            ],
            // Cambiar el email pide la contraseña: con un token robado, si no, bastaría
            // cambiarlo y pedir "olvidé mi contraseña" para quedarse con la cuenta.
            'current_password' => [
                Rule::requiredIf(fn () => $this->input('email') !== mb_strtolower($this->user()->email)),
                'nullable', 'string', 'current_password',
            ],
        ];
    }
}
