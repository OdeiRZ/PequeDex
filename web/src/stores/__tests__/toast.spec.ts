import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useToastStore } from '@/stores/toast'
import { useAuthStore, type User } from '@/stores/auth'

describe('toast store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows a message and clears it automatically after a few seconds', () => {
    const toast = useToastStore()

    toast.show('Eliminado.')
    expect(toast.message).toBe('Eliminado.')

    vi.advanceTimersByTime(3000)
    expect(toast.message).toBeNull()
  })

  it('replaces the current message and restarts the timer instead of queuing', () => {
    const toast = useToastStore()

    toast.show('Eliminado.')
    vi.advanceTimersByTime(2000)

    toast.show('Guardado.')
    expect(toast.message).toBe('Guardado.')

    // The first call's timer would have fired here if it hadn't been
    // cleared - message must still be the second one, not null.
    vi.advanceTimersByTime(1000)
    expect(toast.message).toBe('Guardado.')

    vi.advanceTimersByTime(2000)
    expect(toast.message).toBeNull()
  })

  it('defaults to type success and bumps key on every show', () => {
    const toast = useToastStore()

    toast.show('Guardado.')
    expect(toast.type).toBe('success')
    const firstKey = toast.key

    toast.show('Guardado.')
    expect(toast.key).toBe(firstKey + 1)
  })

  it('accepts an explicit error type', () => {
    const toast = useToastStore()

    toast.show('No se ha podido guardar.', 'error')
    expect(toast.type).toBe('error')
  })

  it('gives more time when there is something to press, and none of it runs out while held', () => {
    const toast = useToastStore()
    const run = vi.fn()

    toast.show('Eliminado.', 'success', { label: 'Deshacer', run })
    vi.advanceTimersByTime(6000)
    expect(toast.message).toBe('Eliminado.')

    toast.hold()
    vi.advanceTimersByTime(60_000)
    expect(toast.message).toBe('Eliminado.')

    toast.resume()
    vi.advanceTimersByTime(7000)
    expect(toast.message).toBeNull()
    expect(toast.action).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })

  it('runs its action once and closes, leaving room for what the action shows', () => {
    const toast = useToastStore()
    const run = vi.fn(() => toast.show('Recuperado.'))
    toast.show('Eliminado.', 'success', { label: 'Deshacer', run })

    toast.runAction()
    expect(run).toHaveBeenCalledOnce()
    expect(toast.message).toBe('Recuperado.')
    expect(toast.action).toBeNull()

    toast.runAction()
    expect(run).toHaveBeenCalledOnce()
  })

  it('vibrates on show by default (no user yet, or the setting left on)', () => {
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, vibrate })

    useToastStore().show('Guardado.')

    expect(vibrate).toHaveBeenCalledWith(10)
  })

  it('does not vibrate when interaction_feedback_enabled is off', () => {
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, vibrate })
    useAuthStore().user = { interaction_feedback_enabled: false } as unknown as User

    useToastStore().show('Guardado.')

    expect(vibrate).not.toHaveBeenCalled()
  })

  it('uses the error vibration pattern for an error toast', () => {
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', { ...navigator, vibrate })

    useToastStore().show('No se ha podido guardar.', 'error')

    expect(vibrate).toHaveBeenCalledWith([12, 40, 12])
  })
})
