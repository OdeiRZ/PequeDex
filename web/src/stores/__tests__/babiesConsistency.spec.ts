import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
// Los stores antes que lib/api (ver pendingWrites.spec.ts).
import { useAuthStore, type User } from '@/stores/auth'
import { useBabiesStore, type Baby, type Feed, type TimelineEntry } from '@/stores/babies'
import { usePendingWritesStore } from '@/stores/pendingWrites'
import { apiClient } from '@/lib/api'
import { loadQueue, OFFLINE_QUEUE_KEY } from '@/lib/offlineQueue'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  }
})

const noNetwork = { isAxiosError: true, code: 'ERR_NETWORK' }
const rejected = { isAxiosError: true, response: { status: 422, data: {} } }

const ana = { id: 1, name: 'Ana', birth_date: '2026-08-01', vaccinations_enabled: false } as Baby
const leo = { id: 2, name: 'Leo', birth_date: '2024-02-01', vaccinations_enabled: false } as Baby

const feed = (id: number, patch: Partial<Feed> = {}): TimelineEntry => {
  const data = {
    id,
    baby_id: 1,
    user_id: 1,
    type: 'biberon',
    side: null,
    milk_type: null,
    amount_ml: 100,
    started_at: '2026-08-30T08:00:00.000Z',
    ended_at: null,
    notes: null,
    ...patch,
  } as Feed
  return { type: 'feed', at: data.started_at, data }
}

/** Una respuesta que llega cuando el test quiera. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function storeWith(current: Baby = ana) {
  const store = useBabiesStore()
  store.babies = [ana, leo]
  store.current = current
  return store
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  for (const method of ['get', 'post', 'put', 'delete'] as const) {
    vi.mocked(apiClient[method]).mockReset()
  }
})

describe('data of one baby never shows under another', () => {
  it.each([
    ['fetchGrowthMeasurements', 'growthMeasurements', { data: [{ id: 9 }] }],
    ['fetchGrowthReference', 'growthReference', { data: { curves: {} } }],
    ['fetchMilestones', 'milestones', { data: [{ id: 9 }] }],
    ['fetchSleepPrediction', 'sleepPrediction', { data: { has_enough_data: true } }],
    ['fetchFeedPrediction', 'feedPrediction', { data: { has_enough_data: true } }],
    ['fetchTemperatures', 'temperatures', { data: [{ id: 9 }] }],
    ['fetchRecentDiaperChanges', 'recentDiaperChanges', { data: [{ id: 9 }] }],
    ['fetchVitaminDSchedule', 'vitaminDSchedule', { data: { id: 9 }, recent_doses: [] }],
    ['fetchVaccinations', 'vaccinations', { data: [{ id: 9 }], template: null }],
    ['fetchContractions', 'contractions', { data: [{ id: 9 }] }],
    ['fetchStatsData', 'statsSleeps', { data: [{ id: 9 }] }],
  ] as const)('%s ignores an answer that arrives after switching', async (action, field, body) => {
    const store = storeWith()
    const answer = deferred<unknown>()
    vi.mocked(apiClient.get).mockReturnValue(answer.promise as never)

    const running = (store[action] as () => Promise<void>)()
    store.switchBaby(2)
    const empty = JSON.stringify(store[field])
    answer.resolve({ data: body })
    await running

    expect(JSON.stringify(store[field])).toBe(empty)
  })

  it('does not bring the previous baby back when a setting of theirs is refused', async () => {
    const store = storeWith()
    store.growthMeasurements = [{ id: 5, baby_id: 1 } as never]
    const answer = deferred<unknown>()
    vi.mocked(apiClient.put).mockReturnValue(answer.promise as never)

    const saving = store.updateBaby({ name: 'Otro' })
    store.switchBaby(2)
    answer.reject(rejected)
    await expect(saving).rejects.toBe(rejected)

    expect(store.current?.id).toBe(2)
    expect(store.growthMeasurements).toEqual([])
    expect(store.babies.find((baby) => baby.id === 1)?.name).toBe('Ana')
  })
})

describe('changes made without a connection', () => {
  it('keeps two changes to different fields of the baby, and sends both in order', async () => {
    const store = storeWith()
    vi.mocked(apiClient.put).mockRejectedValue(noNetwork)
    await store.updateBaby({ water_broke_at: '2026-08-01T10:00:00Z' })
    await store.updateBaby({ sex: 'nina' })
    await store.updateBaby({ sex: 'nino' })

    const pending = usePendingWritesStore()
    expect(pending.items.map((item) => item.body)).toEqual([
      { water_broke_at: '2026-08-01T10:00:00Z' },
      { sex: 'nino' },
    ])
    expect(store.current).toMatchObject({ water_broke_at: '2026-08-01T10:00:00Z', sex: 'nino' })
  })

  it('shows a log for a past day while that day is on screen', async () => {
    const store = storeWith()
    store.dayTimeline = [feed(1)]
    vi.mocked(apiClient.post).mockRejectedValue(noNetwork)

    await store.createSleep({ started_at: '2026-08-30T10:00:00.000Z', ended_at: null })
    expect(store.dayTimeline.map((entry) => entry.type)).toEqual(['sleep', 'feed'])

    store.updateQueued(store.offlineQueue[0]!.tempId, { ended_at: '2026-08-30T11:00:00.000Z' })
    expect(store.dayTimeline).toHaveLength(2)
    expect(store.dayTimeline[0]!.data).toMatchObject({ ended_at: '2026-08-30T11:00:00.000Z' })
  })

  it('times a contraction from start to finish, and sends it once', async () => {
    const store = storeWith()
    vi.mocked(apiClient.post).mockRejectedValue(noNetwork)

    expect(await store.startContraction()).toBe('queued')
    const running = store.contractions[0]!
    expect(running.ended_at).toBeNull()
    expect(store.timeline).toEqual([])

    const ended_at = new Date().toISOString()
    await store.updateContraction(running.id, { ...running, ended_at })
    expect(store.contractions).toHaveLength(1)
    expect(store.contractions[0]!.ended_at).toBe(ended_at)

    // Tras recargar la app sigue ahí, también si la lista del servidor no la trae.
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [] } })
    await store.fetchContractions()
    expect(store.contractions).toHaveLength(1)

    // Vuelve la red. El primer intento pudo llegar: el servidor devuelve la versión sin
    // terminar y el final se manda aparte.
    const saved = { ...running, id: 40, client_uuid: store.offlineQueue[0]!.clientUuid }
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: saved } })
    vi.mocked(apiClient.put).mockResolvedValue({ data: { data: { ...saved, ended_at } } })
    await store.flushOfflineQueue()

    expect(store.contractions).toEqual([{ ...saved, ended_at }])
    expect(store.offlineQueue).toEqual([])
    expect(store.offlineUpdates).toEqual([])
  })

  it('takes the queued contractions along when deleting them all', async () => {
    const store = storeWith()
    vi.mocked(apiClient.post).mockRejectedValue(noNetwork)
    await store.startContraction()
    vi.mocked(apiClient.delete).mockResolvedValue({})

    await store.deleteAllContractions()

    expect(store.contractions).toEqual([])
    // Ya se intentó enviar: queda marcada para borrarla también del servidor.
    expect(store.offlineQueue.every((log) => log.discarded)).toBe(true)
  })
})

describe('a change that was still being sent', () => {
  it('does not bring back an entry deleted meanwhile', async () => {
    const store = storeWith()
    store.timeline = [feed(1)]
    const answer = deferred<unknown>()
    vi.mocked(apiClient.put).mockReturnValue(answer.promise as never)
    vi.mocked(apiClient.delete).mockReturnValue(new Promise(() => {}))

    void store.updateFeed(1, { type: 'biberon', amount_ml: 150, started_at: feed(1).at })
    void store.deleteFeed(1)
    answer.resolve({ data: { data: feed(1, { amount_ml: 150 }).data } })
    await vi.waitFor(() => expect(apiClient.delete).toHaveBeenCalled())

    expect(store.timeline).toEqual([])
  })

  it('reads the saved data again, without a conditional, when the server refuses it', async () => {
    const store = storeWith()
    store.timeline = [feed(1)]
    store.timelineEtag = '"t"'
    store.bootstrapEtag = '"b"'
    vi.mocked(apiClient.put).mockRejectedValue(rejected)
    vi.mocked(apiClient.get).mockResolvedValue({ data: {} })

    await expect(
      store.updateFeed(1, { type: 'biberon', amount_ml: 0, started_at: feed(1).at }),
    ).rejects.toBe(rejected)

    expect(apiClient.get).toHaveBeenCalledWith(
      '/babies/1/bootstrap',
      expect.objectContaining({ headers: undefined }),
    )
  })
})

describe('the same queue in two tabs', () => {
  it('reads again what the other tab stored', async () => {
    const store = storeWith()
    vi.mocked(apiClient.post).mockRejectedValue(noNetwork)
    await store.createSleep({ started_at: '2026-08-30T10:00:00.000Z', ended_at: null })
    const other = { ...loadQueue()[0]!, clientUuid: 'otra', tempId: -5 }
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify([other]))

    store.reloadQueues()

    expect(store.offlineQueue).toEqual([other])
    expect(store.timeline.map((entry) => entry.pending)).toEqual(['otra'])
  })
})

describe('the account', () => {
  const user = { id: 1, name: 'Persona', avatar: null, alerts_enabled: true } as User

  it('keeps an option changed offline when the profile is saved', async () => {
    const auth = useAuthStore()
    auth.user = user
    vi.mocked(apiClient.put).mockRejectedValueOnce(noNetwork)
    await auth.updateAlertsEnabled(false)
    vi.mocked(apiClient.put).mockResolvedValueOnce({ data: { ...user, name: 'Nuevo' } })

    await auth.updateProfile({ name: 'Nuevo', email: 'a@example.com' })

    expect(auth.user).toMatchObject({ name: 'Nuevo', alerts_enabled: false })
  })

  it('ignores the user of a session that was closed while it was on its way', async () => {
    const auth = useAuthStore()
    auth.setSession(user, 'viejo')
    const answer = deferred<unknown>()
    vi.mocked(apiClient.get).mockReturnValueOnce(answer.promise as never)
    vi.mocked(apiClient.post).mockResolvedValue({})

    const reading = auth.fetchCurrentUser()
    auth.logout()
    auth.setSession({ ...user, id: 2, name: 'Otra' }, 'nuevo')
    answer.resolve({ data: user })
    await reading

    expect(auth.user?.name).toBe('Otra')
  })

  it('stops sending the queue of an account once it logs out', async () => {
    const auth = useAuthStore()
    auth.setSession(user, 'viejo')
    const store = storeWith()
    vi.mocked(apiClient.post).mockResolvedValue({})
    vi.mocked(apiClient.put).mockRejectedValue(noNetwork)
    store.timeline = [feed(1), feed(2)]
    await store.updateFeed(1, { type: 'biberon', amount_ml: 1, started_at: feed(1).at })
    await store.updateFeed(2, { type: 'biberon', amount_ml: 2, started_at: feed(2).at })

    const first = deferred<unknown>()
    vi.mocked(apiClient.put).mockReset()
    vi.mocked(apiClient.put).mockReturnValueOnce(first.promise as never)
    vi.mocked(apiClient.put).mockResolvedValue({ data: {} })
    void store.flushOfflineQueue()
    auth.logout()
    first.resolve({ data: { data: feed(1).data } })
    await store.whenFlushIdle()

    expect(apiClient.put).toHaveBeenCalledTimes(1)
    expect(store.timeline).toEqual([])
  })
})

describe('pending writes', () => {
  it('counts what was sent only once, for whoever started sending', async () => {
    const pending = usePendingWritesStore()
    vi.mocked(apiClient.put).mockRejectedValueOnce(noNetwork)
    await pending.commit({ key: 'k', method: 'put', url: '/x', body: { a: 1 } }, apiClient)
    vi.mocked(apiClient.put).mockResolvedValue({})

    const results = await Promise.all([pending.flush(apiClient), pending.flush(apiClient)])

    expect(results.map((result) => result.sent)).toEqual([1, 0])
  })
})
