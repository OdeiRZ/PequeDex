<?php

namespace App\Http\Requests\Concerns;

/**
 * El código de invitación se guarda en mayúsculas y sin separadores. Quien lo copia a
 * mano o lo recibe por mensaje lo escribe en minúsculas, con espacios o con guiones:
 * es el mismo código, no uno equivocado.
 */
trait NormalizesInviteCode
{
    protected function normalizeInviteCode(): void
    {
        if (is_string($this->input('invite_code'))) {
            $code = mb_strtoupper((string) preg_replace('/[\s\-]+/u', '', $this->input('invite_code')));
            $this->merge(['invite_code' => $code === '' ? null : $code]);
        }
    }
}
