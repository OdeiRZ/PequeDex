<?php

namespace App\Http\Controllers\Milestones;

use App\Http\Controllers\Controller;
use App\Http\Requests\Milestones\StoreMilestoneRequest;
use App\Http\Requests\Milestones\UpdateMilestoneRequest;
use App\Models\Baby;
use App\Models\Milestone;
use App\Services\Milestones\PhotoProcessor;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class MilestoneController extends Controller
{
    public function index(Baby $baby): JsonResponse
    {
        $this->authorize('view', $baby);

        return response()->json([
            'data' => $baby->milestones()->orderByDesc('achieved_at')->get()->each->loadLikers(),
        ]);
    }

    // StoreMilestoneRequest/UpdateMilestoneRequest authorize themselves
    // (via AuthorizesBabyAccess) - before rules() runs, not after,
    // unlike an explicit $this->authorize() here would be (see that
    // trait's own docblock for why the difference matters for this
    // baby's data).
    public function store(StoreMilestoneRequest $request, Baby $baby, PhotoProcessor $processor): JsonResponse
    {
        $milestone = $baby->milestones()->create([
            'achieved_at' => $request->validated('achieved_at'),
            'title' => $request->validated('title'),
            'category' => $request->validated('category'),
            'description' => $request->validated('description'),
            'user_id' => $request->user()->id,
            'photo_path' => $request->hasFile('photo')
                ? $this->storePhoto($request->file('photo'), $baby, $processor)
                : null,
        ]);

        return response()->json(['data' => $milestone->loadLikers()], 201);
    }

    public function update(UpdateMilestoneRequest $request, Baby $baby, int $milestone, PhotoProcessor $processor): JsonResponse
    {
        $milestoneModel = $baby->milestones()->findOrFail($milestone);

        $attributes = [
            'achieved_at' => $request->validated('achieved_at'),
            'title' => $request->validated('title'),
            'category' => $request->validated('category'),
            'description' => $request->validated('description'),
        ];

        $oldPhoto = $milestoneModel->photo_path;
        $replaced = false;

        // Primero se sube la nueva y se guarda el hito; la foto vieja se borra al final: si
        // algo fallaba entre medias, el hito se quedaba apuntando a un fichero inexistente.
        if ($request->hasFile('photo')) {
            $attributes['photo_path'] = $this->storePhoto($request->file('photo'), $baby, $processor);
            $replaced = true;
        } elseif ($request->boolean('remove_photo')) {
            $attributes['photo_path'] = null;
            $replaced = true;
        }

        $milestoneModel->update($attributes);

        if ($replaced && $oldPhoto) {
            Storage::disk(config('filesystems.milestones_disk'))->delete($oldPhoto);
        }

        return response()->json(['data' => $milestoneModel->loadLikers()]);
    }

    public function destroy(Baby $baby, int $milestone): JsonResponse
    {
        $this->authorize('update', $baby);

        $milestoneModel = $baby->milestones()->findOrFail($milestone);
        $milestoneModel->delete();
        // Después: si el borrado fallaba, el hito se quedaba sin su foto.
        $this->deleteExistingPhoto($milestoneModel);

        return response()->json(status: 204);
    }

    // A single toggle, not separate like/unlike routes - the caller
    // doesn't need to know its own current state first, it just flips it.
    public function toggleLike(Request $request, Baby $baby, int $milestone): JsonResponse
    {
        $this->authorize('view', $baby);

        $milestoneModel = $baby->milestones()->findOrFail($milestone);
        $user = $request->user();

        if ($milestoneModel->likedBy()->where('user_id', $user->id)->exists()) {
            $milestoneModel->likedBy()->detach($user->id);
        } else {
            try {
                $milestoneModel->likedBy()->attach($user->id);
            } catch (QueryException $e) {
                // A concurrent double-tap can race past the exists()
                // check above and the pivot's own unique constraint
                // before either request commits (hallazgo de una
                // auditoría de código) - the end state either request
                // actually wanted (liked) is already true either way, so
                // only that specific violation (SQLSTATE class "23") is
                // swallowed instead of surfacing as a 500; any other
                // failure still bubbles up.
                if (! str_starts_with($e->getCode(), '23')) {
                    throw $e;
                }
            }
        }

        return response()->json(['data' => $milestoneModel->loadLikers()]);
    }

    /**
     * Guarda la foto reducida (PhotoProcessor: WebP de 1600 px como
     * máximo, ~150-400 KB en vez de los megas de una foto de móvil). Si no se
     * puede procesar se rechaza: guardar el original dejaba sus metadatos (EXIF,
     * con la ubicación) y hasta 8 MB sin reducir.
     */
    private function storePhoto(UploadedFile $photo, Baby $baby, PhotoProcessor $processor): string
    {
        $disk = config('filesystems.milestones_disk');
        $webp = $processor->process($photo);

        if ($webp === null) {
            throw ValidationException::withMessages(['photo' => [__('No se pudo procesar la imagen. Prueba con otra foto.')]]);
        }

        $path = "milestones/{$baby->id}/".Str::uuid().'.webp';
        Storage::disk($disk)->put($path, $webp);

        return $path;
    }

    private function deleteExistingPhoto(Milestone $milestone): void
    {
        if ($milestone->photo_path) {
            Storage::disk(config('filesystems.milestones_disk'))->delete($milestone->photo_path);
        }
    }
}
