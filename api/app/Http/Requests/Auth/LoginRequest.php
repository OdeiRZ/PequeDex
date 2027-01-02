<?php

namespace App\Http\Requests\Auth;

use App\Http\Requests\Concerns\NormalizesEmail;
use Illuminate\Foundation\Http\FormRequest;

class LoginRequest extends FormRequest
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
            'email' => ['required', 'string', 'email'],
            'password' => ['required', 'string'],
            // Cómo se llama el dispositivo en la lista de sesiones abiertas. Opcional: las
            // versiones de la app ya guardadas en un móvil no lo mandan.
            'device_name' => ['nullable', 'string', 'max:255'],
        ];
    }
}
