import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import DashboardView from '@/views/DashboardView.vue'
import DailyRhythm from '@/components/DailyRhythm.vue'
import TodaySummary from '@/components/TodaySummary.vue'
import VitaminDReminderCard from '@/components/VitaminDReminderCard.vue'
import { useAuthStore, type User } from '@/stores/auth'
import { i18n } from '@/i18n'
import { apiClient } from '@/lib/api'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  }
})

const ana = {
  id: 1,
  name: 'Ana',
  birth_date: '2026-09-01',
  due_date: null,
  sex: null,
  region: null,
  vaccinations_enabled: false,
  invite_code: 'AAAA1111',
  water_broke_at: null,
}

function feed(id: number, babyId: number, at: Date, ml: number) {
  return {
    type: 'feed',
    at: at.toISOString(),
    data: {
      id,
      baby_id: babyId,
      user_id: 1,
      type: 'biberon',
      side: null,
      milk_type: null,
      amount_ml: ml,
      started_at: at.toISOString(),
      ended_at: null,
      notes: null,
    },
  }
}

function bootstrap(timeline: unknown[] = [], extra: Record<string, unknown> = {}) {
  return {
    timeline: { data: timeline },
    timeline_etag: null,
    growth_measurements: { data: [] },
    milestones: { data: [] },
    sleep_prediction: { data: null },
    feed_prediction: { data: null },
    vitamin_d_schedule: { data: null, recent_doses: [] },
    temperatures: { data: [] },
    recent_diaper_changes: { data: [] },
    ...extra,
  }
}

const ok = (data: unknown) => ({ status: 200, headers: {}, data })

describe('DashboardView', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    localStorage.clear()
    vi.resetAllMocks()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    Element.prototype.scrollTo = vi.fn() as never
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.useRealTimers()
  })

  async function mountDashboard() {
    const routes = ['dashboard', 'stats', 'vaccinations', 'sounds', 'contractions']
    const router = createRouter({
      history: createMemoryHistory(),
      routes: routes.map((name) => ({
        path: name === 'dashboard' ? '/' : `/${name}`,
        name,
        component: { template: '<div />' },
      })),
    })
    useAuthStore().user = {
      id: 1,
      name: 'Cuidador',
      today_summary_enabled: true,
      swipe_to_delete_enabled: false,
    } as User

    wrapper = mount(DashboardView, {
      global: { plugins: [router, i18n], directives: { press: {} }, stubs: { teleport: true } },
    })
    await flushPromises()
    return wrapper
  }

  describe('when midnight passes with the app open', () => {
    const tonight = new Date(2026, 11, 10, 22, 0)
    const tomorrowMorning = new Date(2026, 11, 11, 7, 30)
    const schedule = {
      data: {
        id: 1,
        baby_id: 1,
        enabled: true,
        start_date: '2026-10-01',
        end_date: '2027-10-01',
      },
      recent_doses: [{ id: 5, baby_id: 1, date: '2026-12-10', given: true }],
    }

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
      })
      vi.setSystemTime(tonight)
      vi.mocked(apiClient.get).mockImplementation(async (url) => {
        if (url === '/babies') return ok({ data: [ana] })
        const lastNight = feed(1, 1, new Date(2026, 11, 10, 21, 0), 90)
        if (url.endsWith('/bootstrap'))
          return ok(bootstrap([lastNight], { vitamin_d_schedule: schedule }))
        return ok({ data: [feed(2, 1, new Date(2026, 11, 11, 7, 0), 120), lastNight] })
      })
      vi.mocked(apiClient.put).mockResolvedValue(ok({ data: {} }))
    })

    async function comeBackInTheMorning() {
      vi.setSystemTime(tomorrowMorning)
      document.dispatchEvent(new Event('visibilitychange'))
      await flushPromises()
    }

    it('moves "today" to the new day in the rhythm, the summary and the vitamin D card', async () => {
      const view = await mountDashboard()
      expect(view.findComponent(DailyRhythm).props('day')).toBe('2026-12-10')
      expect(view.findComponent(VitaminDReminderCard).text()).toContain('Vitamina D de hoy, dada')

      await comeBackInTheMorning()

      expect(view.findComponent(DailyRhythm).props()).toMatchObject({
        day: '2026-12-11',
        isToday: true,
      })
      expect(view.findComponent(TodaySummary).props('day')).toBe('2026-12-11')
      expect(view.findComponent(VitaminDReminderCard).text()).not.toContain('dada')
    })

    it('logs the vitamin D dose on the new day, not on the previous one', async () => {
      const view = await mountDashboard()
      await comeBackInTheMorning()
      vi.advanceTimersByTime(1000)
      await flushPromises()

      const give = view
        .findComponent(VitaminDReminderCard)
        .findAll('button')
        .find((button) => button.text() === 'Dar')
      await give!.trigger('click')
      await flushPromises()

      expect(apiClient.put).toHaveBeenCalledWith(
        '/babies/1/vitamin-d-doses',
        { date: '2026-12-11', given: true },
        expect.anything(),
      )
    })

    it('leaves a past day chosen by hand where it was', async () => {
      const view = await mountDashboard()
      view.findComponent(DailyRhythm).vm.$emit('select', '2026-12-08')
      await flushPromises()

      await comeBackInTheMorning()

      expect(view.findComponent(DailyRhythm).props()).toMatchObject({
        day: '2026-12-08',
        isToday: false,
      })
    })
  })
})
