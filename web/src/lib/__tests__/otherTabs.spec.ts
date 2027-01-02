import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OFFLINE_QUEUE_KEY } from '@/lib/offlineQueue'
import { PENDING_WRITES_KEY } from '@/lib/pendingWrites'
import { watchOtherTabs } from '@/lib/otherTabs'
import { TOKEN_STORAGE_KEY } from '@/lib/api'

const changed = (key: string | null) => window.dispatchEvent(new StorageEvent('storage', { key }))

describe('watchOtherTabs', () => {
  beforeEach(() => localStorage.clear())

  it('tells what the other tab changed, until it is stopped', () => {
    localStorage.setItem(TOKEN_STORAGE_KEY, 'mio')
    const on = {
      currentToken: () => 'mio',
      onQueues: vi.fn(),
      onWrites: vi.fn(),
      onSession: vi.fn(),
    }
    const stop = watchOtherTabs(on)

    changed(OFFLINE_QUEUE_KEY)
    changed(PENDING_WRITES_KEY)
    changed(TOKEN_STORAGE_KEY)
    changed('otra-cosa')
    expect([on.onQueues, on.onWrites, on.onSession].map((f) => f.mock.calls.length)).toEqual([
      1, 1, 0,
    ])

    localStorage.setItem(TOKEN_STORAGE_KEY, 'de-otra-cuenta')
    changed(TOKEN_STORAGE_KEY)
    expect(on.onSession).toHaveBeenCalledOnce()

    stop()
    changed(OFFLINE_QUEUE_KEY)
    expect(on.onQueues).toHaveBeenCalledOnce()
  })
})
