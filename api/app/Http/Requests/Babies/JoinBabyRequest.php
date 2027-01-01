<?php

namespace App\Http\Requests\Babies;

use App\Http\Requests\Concerns\NormalizesInviteCode;
use Illuminate\Foundation\Http\FormRequest;

class JoinBabyRequest extends FormRequest
{
    use NormalizesInviteCode;

    protected function prepareForValidation(): void
    {
        $this->normalizeInviteCode();
    }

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
            'invite_code' => ['required', 'string', 'exists:babies,invite_code'],
        ];
    }
}
