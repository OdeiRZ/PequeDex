<?php

namespace App\Http\Controllers\Feeds;

use App\Enums\FeedType;
use App\Http\Controllers\Concerns\CreatesIdempotently;
use App\Http\Controllers\Controller;
use App\Http\Requests\Feeds\StoreFeedRequest;
use App\Http\Requests\Feeds\UpdateFeedRequest;
use App\Models\Baby;
use Illuminate\Http\JsonResponse;

class FeedController extends Controller
{
    use CreatesIdempotently;

    public function index(Baby $baby): JsonResponse
    {
        $this->authorize('view', $baby);

        return response()->json(['data' => $baby->feeds()->orderByDesc('started_at')->limit(self::INDEX_LIMIT)->get()]);
    }

    // StoreFeedRequest/UpdateFeedRequest authorize themselves (via
    // AuthorizesBabyAccess) - before rules() runs, not after, unlike an
    // explicit $this->authorize() here would be (see that trait's own
    // docblock for why the difference matters for this baby's data).
    public function store(StoreFeedRequest $request, Baby $baby): JsonResponse
    {
        return $this->createOnce($baby->feeds(), [
            ...$request->validated(),
            'user_id' => $request->user()->id,
        ]);
    }

    public function update(UpdateFeedRequest $request, Baby $baby, int $feed): JsonResponse
    {
        // Fetched through the baby's own relationship, not a bare
        // Feed::findOrFail($feed) - guarantees the feed actually belongs
        // to this baby (and not some other one the URL's own {baby}
        // segment doesn't match) rather than trusting the two route
        // segments agree with each other.
        $feedModel = $baby->feeds()->findOrFail($feed);
        // Lo que no va con el nuevo tipo de toma se vacía: un biberón corregido a
        // pecho conservaba sus mililitros, y luego no dejaba finalizar la toma.
        $notApplicable = match ($request->enum('type', FeedType::class)) {
            FeedType::Pecho => ['amount_ml'],
            FeedType::Biberon => ['side', 'milk_type', 'ended_at'],
            default => ['side', 'milk_type', 'ended_at', 'amount_ml'],
        };
        $feedModel->update([...$request->validated(), ...array_fill_keys($notApplicable, null)]);

        return response()->json(['data' => $feedModel]);
    }

    public function destroy(Baby $baby, int $feed): JsonResponse
    {
        $this->authorize('update', $baby);

        $baby->feeds()->findOrFail($feed)->delete();

        return response()->json(status: 204);
    }
}
