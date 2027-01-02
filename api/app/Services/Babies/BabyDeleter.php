<?php

namespace App\Services\Babies;

use App\Models\Baby;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;

/**
 * Borra un bebé con todo lo suyo. En la base de datos cae en cascada; las fotos de los hitos
 * están en un disco aparte, y se borran solo cuando el borrado ya es firme: si la transacción
 * se deshacía después, el bebé seguía ahí con los hitos apuntando a fotos inexistentes.
 */
class BabyDeleter
{
    public function delete(Baby $baby): void
    {
        $photoPaths = $baby->milestones()->whereNotNull('photo_path')->pluck('photo_path')->all();

        $baby->delete();

        if ($photoPaths !== []) {
            DB::afterCommit(fn () => Storage::disk(config('filesystems.milestones_disk'))->delete($photoPaths));
        }
    }
}
