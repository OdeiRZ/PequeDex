<?php

namespace App\Http\Requests\Concerns;

/**
 * El email se guarda y se compara en minúsculas y sin espacios: en PostgreSQL
 * `Ana@x.com` y `ana@x.com` eran cuentas distintas, y quien se registró con
 * mayúscula y luego escribía en minúscula no podía entrar ni recuperar la contraseña.
 */
trait NormalizesEmail
{
    protected function prepareForValidation(): void
    {
        if (is_string($this->input('email'))) {
            $this->merge(['email' => mb_strtolower(trim($this->input('email')))]);
        }
    }
}
