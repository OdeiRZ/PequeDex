import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import AccountSheet from '@/components/AccountSheet.vue'
import { i18n } from '@/i18n'
import { apiClient } from '@/lib/api'
import { useAuthStore, type User } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  }
})

const USER = {
  id: 1,
  name: 'Ana',
  email: 'ana@example.test',
  avatar: null,
  action_bar_categories: ['feed', 'sleep', 'diaper'],
  predictions_enabled: true,
  swipe_to_delete_enabled: false,
  today_summary_enabled: true,
  interaction_feedback_enabled: false,
  default_diaper_size: null,
  default_feed_duration_minutes: 15,
  default_temperature_method: null,
  sounds_enabled: true,
  stats_enabled: false,
  alerts_enabled: true,
  temperature_panel_enabled: true,
  milestones_enabled: true,
  email_verified_at: null,
  email_verification_required: false,
} as User

describe('AccountSheet', () => {
  let sheet: VueWrapper | undefined

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
    vi.mocked(apiClient.put).mockReset().mockResolvedValue({ data: {} })
  })

  afterEach(() => sheet?.unmount())

  // Sin sustituir el <Teleport>: el de pruebas vuelve a crear todo el contenido en cada
  // cambio, y aquí se comprueba también que el interruptor es siempre el mismo.
  async function openSheet() {
    useAuthStore().user = { ...USER }
    useUiStore().accountSheetOpen = true
    sheet = mount(AccountSheet, {
      attachTo: document.body,
      global: { plugins: [i18n, createRouter({ history: createMemoryHistory(), routes: [] })] },
    })
    await flushPromises()
  }

  const byName = (name: string) =>
    [...document.querySelectorAll<HTMLElement>('[aria-label]')].find(
      (element) => element.getAttribute('aria-label') === name,
    )!

  async function tap(element: HTMLElement) {
    element.click()
    await flushPromises()
  }

  it('los interruptores empiezan como está la cuenta y se guardan al tocarlos', async () => {
    await openSheet()
    const switches = [...document.querySelectorAll('[role="switch"]')]
    expect(
      switches.map((s) => [s.getAttribute('aria-label'), s.getAttribute('aria-checked')]),
    ).toEqual([
      ['Predicciones', 'true'],
      ['Tarjetas resumen del día', 'true'],
      ['Sonidos para dormir', 'true'],
      ['Estadísticas', 'false'],
      ['Avisos', 'true'],
      ['Panel de temperatura', 'true'],
      ['Borrar deslizando', 'false'],
      ['Sonido y vibración al interactuar', 'false'],
    ])

    const swipe = byName('Borrar deslizando')
    await tap(swipe)

    expect(apiClient.put).toHaveBeenCalledWith(
      '/user/swipe-to-delete',
      { swipe_to_delete_enabled: true },
      expect.anything(),
    )
    expect(swipe.isConnected).toBe(true)
    expect(swipe.getAttribute('aria-checked')).toBe('true')
  })

  it('un interruptor se cambia tocando también el texto de su fila, y se lee con su explicación', async () => {
    await openSheet()
    const predictions = byName('Predicciones')
    const explanation = document.getElementById(predictions.getAttribute('aria-describedby')!)!
    expect(explanation.textContent).toMatch(/próxima toma/)

    await tap(explanation)

    expect(predictions.getAttribute('aria-checked')).toBe('false')
    expect(apiClient.put).toHaveBeenCalledTimes(1)
  })

  it('si el servidor rechaza el cambio, el ajuste vuelve a como estaba y se avisa', async () => {
    vi.mocked(apiClient.put).mockRejectedValue({
      isAxiosError: true,
      response: { status: 422, data: {} },
    })
    await openSheet()

    await tap(byName('Estadísticas'))

    expect(byName('Estadísticas').getAttribute('aria-checked')).toBe('false')
    expect(useToastStore().type).toBe('error')
  })

  it('la barra de accesos no baja del mínimo, y Hitos va aparte', async () => {
    await openSheet()
    expect(byName('+ Toma').hasAttribute('disabled')).toBe(true)

    await tap(byName('+ Hito'))
    expect(apiClient.put).toHaveBeenLastCalledWith(
      '/user/milestones',
      { milestones_enabled: false },
      expect.anything(),
    )

    await tap(byName('+ Medida'))
    expect(apiClient.put).toHaveBeenLastCalledWith(
      '/user/action-bar',
      { action_bar_categories: ['feed', 'sleep', 'diaper', 'growth'] },
      expect.anything(),
    )
    expect(byName('+ Toma').hasAttribute('disabled')).toBe(false)
  })
})
