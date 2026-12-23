import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { waitAtMost } from '@/lib/waitAtMost'

describe('waitAtMost', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('returns true when the promise finishes in time', async () => {
    const result = waitAtMost(Promise.resolve(1), 3000)
    await expect(result).resolves.toBe(true)
  })

  it('counts a rejection as finished', async () => {
    await expect(waitAtMost(Promise.reject(new Error('x')), 3000)).resolves.toBe(true)
  })

  it('returns false once the margin runs out, leaving the promise running', async () => {
    let finish: () => void = () => {}
    const slow = new Promise<void>((resolve) => (finish = resolve))
    const result = waitAtMost(slow, 3000)

    await vi.advanceTimersByTimeAsync(3000)

    await expect(result).resolves.toBe(false)
    finish()
  })
})
