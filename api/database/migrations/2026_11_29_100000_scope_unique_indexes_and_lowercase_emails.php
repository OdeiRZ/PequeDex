<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * - `client_uuid` pasa de único global a único por bebé: el mismo uuid enviado a otro
 *   bebé chocaba con la restricción y daba un 500 en vez de crearse.
 * - Vacunas: un bebé no puede tener dos veces la misma vacuna de plantilla (dos
 *   peticiones simultáneas al cambiar de comunidad las duplicaban).
 * - Emails: en minúsculas, y único sin distinguir mayúsculas. Si ya hubiera dos cuentas
 *   que solo se diferencian en mayúsculas, no se tocan (no se fusionan cuentas solas).
 */
return new class extends Migration
{
    private const LOGGABLE = ['feeds', 'sleeps', 'diaper_changes', 'temperatures'];

    public function up(): void
    {
        foreach (self::LOGGABLE as $name) {
            Schema::table($name, function (Blueprint $table) use ($name) {
                $table->dropUnique("{$name}_client_uuid_unique");
                $table->unique(['baby_id', 'client_uuid']);
            });
        }

        $duplicateVaccines = DB::table('vaccinations')->whereNotNull('code')
            ->select('baby_id', 'code')->groupBy('baby_id', 'code')->havingRaw('count(*) > 1')->exists();
        if (! $duplicateVaccines) {
            Schema::table('vaccinations', fn (Blueprint $table) => $table->unique(['baby_id', 'code']));
        }

        $duplicateEmails = DB::table('users')->selectRaw('lower(email) as e')->groupByRaw('lower(email)')->havingRaw('count(*) > 1')->exists();
        if (! $duplicateEmails) {
            DB::table('users')->update(['email' => DB::raw('lower(email)')]);
            DB::statement('create unique index users_email_lower_unique on users (lower(email))');
        }
    }

    public function down(): void
    {
        DB::statement('drop index if exists users_email_lower_unique');

        if (Schema::hasIndex('vaccinations', ['baby_id', 'code'], 'unique')) {
            Schema::table('vaccinations', fn (Blueprint $table) => $table->dropUnique(['baby_id', 'code']));
        }

        foreach (self::LOGGABLE as $name) {
            Schema::table($name, function (Blueprint $table) use ($name) {
                $table->dropUnique(['baby_id', 'client_uuid']);
                $table->unique('client_uuid', "{$name}_client_uuid_unique");
            });
        }
    }
};
