import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import StatsView from '@/views/StatsView.vue'
import { useAuthStore, type User } from '@/stores/auth'
import { useBabiesStore, type Baby } from '@/stores/babies'
import { i18n } from '@/i18n'
import { apiClient } from '@/lib/api'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  }
})

const offline = Object.assign(new Error('Network Error'), { isAxiosError: true })

describe('StatsView when something cannot be loaded', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetAllMocks()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
    useAuthStore().user = { id: 1 } as User
    const babies = useBabiesStore()
    babies.babies = [{ id: 1, name: 'Ana', birth_date: '2026-09-01' } as Baby]
    babies.current = babies.babies[0]!
  })

  async function mountStats() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', name: 'dashboard', component: { template: '<div />' } }],
    })
    const wrapper = mount(StatsView, {
      global: { plugins: [router, i18n], directives: { press: {} } },
    })
    await flushPromises()
    return wrapper
  }

  it('says it could not load, not that there is no data', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(offline)

    const wrapper = await mountStats()

    expect(wrapper.find('[role="alert"]').text()).toContain('No se ha podido cargar')
    expect(wrapper.text()).not.toContain('Todavía no hay datos suficientes')
  })

  it('still shows the rest when only one request fails', async () => {
    const day = 86_400_000
    const sleeps = [1, 2, 3, 4, 5].map((i) => ({
      id: i,
      baby_id: 1,
      started_at: new Date(Date.now() - i * day).toISOString(),
      ended_at: new Date(Date.now() - i * day + 7_200_000).toISOString(),
      notes: null,
    }))
    vi.mocked(apiClient.get).mockImplementation(async (url) => {
      if (url.endsWith('/temperatures')) throw offline
      if (url.endsWith('/growth-reference')) throw offline
      if (url.endsWith('/vitamin-d-schedule')) return { data: { data: null, recent_doses: [] } }
      return { data: { data: url.endsWith('/sleeps') ? sleeps : [] } }
    })

    const wrapper = await mountStats()

    expect(useBabiesStore().statsSleeps).toHaveLength(5)
    expect(wrapper.find('[role="alert"]').text()).toContain('Algunos datos no se han podido cargar')
    expect(wrapper.text()).toContain(i18n.global.t('stats.sleep.title'))
  })
})
