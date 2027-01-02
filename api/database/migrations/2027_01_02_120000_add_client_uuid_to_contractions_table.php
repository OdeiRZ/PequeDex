<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Las contracciones también se pueden apuntar sin conexión: el `client_uuid` que pone el
 * móvil evita duplicarlas al reenviar (ver CreatesIdempotently), único por bebé como en
 * las demás tablas.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('contractions', function (Blueprint $table) {
            $table->uuid('client_uuid')->nullable();
            $table->unique(['baby_id', 'client_uuid']);
        });
    }

    public function down(): void
    {
        Schema::table('contractions', function (Blueprint $table) {
            $table->dropUnique(['baby_id', 'client_uuid']);
            $table->dropColumn('client_uuid');
        });
    }
};
