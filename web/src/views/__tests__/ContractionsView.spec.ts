import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import ContractionsView from '@/views/ContractionsView.vue'
import { useBabiesStore, type Baby } from '@/stores/babies'
import { useToastStore } from '@/stores/toast'
import { i18n } from '@/i18n'
import { apiClient } from '@/lib/api'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  }
})

const noNetwork = { isAxiosError: true, code: 'ERR_NETWORK' }

describe('ContractionsView', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    localStorage.clear()
    vi.resetAllMocks()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
    useBabiesStore().current = { id: 1, name: 'Ana', water_broke_at: null } as Baby
  })

  afterEach(() => wrapper?.unmount())

  async function mountView() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'dashboard', component: { template: '<div />' } }],
    })
    wrapper = mount(ContractionsView, {
      global: { plugins: [router, i18n], directives: { press: {} }, stubs: { teleport: true } },
    })
    await flushPromises()
    return wrapper
  }

  it('times a contraction without a connection, and says the saved ones are missing', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(noNetwork)
    vi.mocked(apiClient.post).mockRejectedValue(noNetwork)
    const view = await mountView()

    expect(view.get('[role="alert"]').text()).toContain('Puedes seguir cronometrando')
    expect(view.text()).not.toContain('Todavía no hay contracciones')

    await view.get('.timer-btn').trigger('click')
    await flushPromises()
    expect(view.get('.timer-btn').classes()).toContain('is-running')

    await view.get('.timer-btn').trigger('click')
    await flushPromises()
    expect(view.get('.timer-btn').classes()).not.toContain('is-running')
    expect(useBabiesStore().offlineQueue).toHaveLength(1)
  })

  it('una contracción borrada por error se recupera desde el aviso', async () => {
    const saved = {
      id: 7,
      started_at: '2027-01-01T10:00:00.000Z',
      ended_at: '2027-01-01T10:01:00.000Z',
      intensity: 2,
    }
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [saved] } })
    vi.mocked(apiClient.delete).mockResolvedValue({ data: null })
    vi.mocked(apiClient.post).mockResolvedValue({ data: { data: { ...saved, id: 8 } } })
    const view = await mountView()

    // El nombre de la fila dice también la intensidad, que a la vista son los rayos.
    const row = view
      .findAll('button')
      .find((b) => /^Contracción 1, .+: 01:00, intensa$/.test(b.attributes('aria-label') ?? ''))!
    await row.trigger('click')
    await view
      .findAll('button')
      .find((b) => b.text() === 'Eliminar esta contracción')!
      .trigger('click')
    await flushPromises()
    expect(useBabiesStore().contractions).toHaveLength(0)

    useToastStore().action!.run()
    await flushPromises()

    expect(apiClient.post).toHaveBeenCalledWith(
      '/babies/1/contractions',
      expect.objectContaining({
        started_at: saved.started_at,
        ended_at: saved.ended_at,
        intensity: 2,
      }),
      expect.anything(),
    )
    expect(useBabiesStore().contractions.map((c) => c.id)).toEqual([8])
  })

  it('loads the saved ones as soon as the connection is back', async () => {
    vi.mocked(apiClient.get).mockRejectedValueOnce(noNetwork)
    const view = await mountView()
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [] } })

    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(view.find('[role="alert"]').exists()).toBe(false)
    expect(view.text()).toContain('Todavía no hay contracciones')
  })
})
