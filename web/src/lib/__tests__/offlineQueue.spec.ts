import { describe, it, expect } from 'vitest'
import {
  endpointFor,
  isNetworkError,
  isRetryableError,
  loadQueue,
  pendingEntry,
  saveQueue,
  withPendingEntries,
  type QueuedLog,
} from '@/lib/offlineQueue'
import type { TimelineEntry } from '@/stores/babies'

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

function log(overrides: Partial<QueuedLog> = {}): QueuedLog {
  return {
    clientUuid: 'uuid-1',
    tempId: -1,
    babyId: 7,
    type: 'diaper_change',
    payload: { changed_at: '2026-10-12T08:00:00Z', type: 'mojado' },
    queuedAt: '2026-10-12T08:00:00Z',
    ...overrides,
  }
}

describe('offline queue persistence', () => {
  it('saves and loads the queue, and survives garbage', () => {
    const storage = memoryStorage()
    saveQueue([log()], storage)
    expect(loadQueue(storage)).toEqual([log()])

    storage.setItem('pequedex.offlineQueue', 'not json')
    expect(loadQueue(storage)).toEqual([])
    expect(loadQueue(null)).toEqual([])
  })
})

describe('isNetworkError', () => {
  it('is true only for axios errors without a response', () => {
    expect(isNetworkError({ isAxiosError: true, code: 'ERR_NETWORK' })).toBe(true)
    expect(isNetworkError({ isAxiosError: true, code: 'ECONNABORTED' })).toBe(true)
    expect(isNetworkError({ isAxiosError: true, response: { status: 422 } })).toBe(false)
    expect(isNetworkError({ isAxiosError: true, code: 'ERR_CANCELED' })).toBe(false)
    expect(isNetworkError(new Error('boom'))).toBe(false)
  })
})

describe('pending entries', () => {
  it('builds a timeline entry shaped like the server one, flagged as pending', () => {
    const entry = pendingEntry(
      log({ type: 'sleep', payload: { started_at: '2026-10-12T07:00:00Z', ended_at: null } }),
    )
    expect(entry).toMatchObject({
      type: 'sleep',
      at: '2026-10-12T07:00:00Z',
      pending: 'uuid-1',
      data: { id: -1, baby_id: 7, started_at: '2026-10-12T07:00:00Z', ended_at: null },
    })
  })

  it('re-adds the current baby queued entries to a fresh server timeline, newest first', () => {
    const server: TimelineEntry[] = [
      pendingEntry(
        log({ clientUuid: 'x', payload: { changed_at: '2026-10-12T09:00:00Z', type: 'sucio' } }),
      ),
    ].map((e) => ({ ...e, pending: undefined }))
    const merged = withPendingEntries(
      server,
      [log(), log({ clientUuid: 'other-baby', babyId: 99 })],
      7,
    )
    expect(merged.map((e) => e.pending ?? 'server')).toEqual(['server', 'uuid-1'])
  })

  it('paints once a log the server already has, and not at all if it was deleted', () => {
    const saved = [
      {
        ...pendingEntry(log()),
        pending: undefined,
        data: { ...pendingEntry(log()).data, id: 31, client_uuid: 'uuid-1' },
      },
    ] as unknown as TimelineEntry[]

    expect(withPendingEntries(saved, [log()], 7).map((e) => e.pending)).toEqual(['uuid-1'])
    expect(withPendingEntries(saved, [log({ discarded: true })], 7)).toEqual([])
    expect(withPendingEntries(saved, [], 7)).toBe(saved)
  })

  it('builds the endpoint for each type', () => {
    expect(endpointFor({ babyId: 7, type: 'diaper_change' })).toBe('/babies/7/diaper-changes')
    expect(endpointFor({ babyId: 7, type: 'temperature' })).toBe('/babies/7/temperatures')
  })
})

describe('isRetryableError', () => {
  const http = (status: number) => ({ isAxiosError: true, response: { status } })

  it.each([401, 408, 429, 500, 503, 504])('keeps the log for a %i', (status) => {
    expect(isRetryableError(http(status))).toBe(true)
  })

  it.each([400, 404, 409, 410, 413, 422])('discards the log for a %i', (status) => {
    expect(isRetryableError(http(status))).toBe(false)
  })

  it('keeps the log when there is no network or the request was cut', () => {
    expect(isRetryableError({ isAxiosError: true, code: 'ERR_NETWORK' })).toBe(true)
    expect(isRetryableError({ code: 'ERR_CANCELED' })).toBe(true)
  })
})

describe('a refusal that does not come from the API', () => {
  const answer = (status: number, data: unknown) => ({
    isAxiosError: true,
    response: { status, data },
  })

  it('is kept for later: the platform answers so while the service is down', () => {
    expect(isRetryableError(answer(404, 'Not Found'))).toBe(true)
    expect(isRetryableError(answer(403, '<html>Forbidden</html>'))).toBe(true)
    expect(isRetryableError(answer(404, { message: 'No existe' }))).toBe(false)
    expect(isRetryableError(answer(403, { message: 'No autorizado' }))).toBe(false)
  })
})
