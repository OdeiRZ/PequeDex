import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import DashboardView from '@/views/DashboardView.vue'
import BabyOnboardingWizard from '@/components/BabyOnboardingWizard.vue'
import DailyRhythm from '@/components/DailyRhythm.vue'
import TodaySummary from '@/components/TodaySummary.vue'
import VitaminDReminderCard from '@/components/VitaminDReminderCard.vue'
import { useAuthStore, type User } from '@/stores/auth'
import { useBabiesStore } from '@/stores/babies'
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

  describe('with two babies', () => {
    const blas = { ...ana, id: 2, name: 'Blas', invite_code: 'BBBB2222' }
    const offline = Object.assign(new Error('Network Error'), { isAxiosError: true })
    let down = false

    beforeEach(() => {
      down = false
      vi.mocked(apiClient.get).mockImplementation(async (url) => {
        if (down) throw offline
        if (url === '/babies') return ok({ data: [ana, blas] })
        const now = new Date()
        return ok(
          url.startsWith('/babies/1/')
            ? bootstrap([feed(1, 1, now, 111)], {
                growth_measurements: {
                  data: [{ id: 3, baby_id: 1, measured_at: '2026-12-01', weight_grams: 5555 }],
                },
              })
            : bootstrap([feed(9, 2, now, 222)]),
        )
      })
      vi.mocked(apiClient.delete).mockResolvedValue(ok({}))
    })

    const pill = (view: VueWrapper, name: string) =>
      view.findAll('button').find((button) => button.text() === name)!

    it("never shows one baby's log under the other's name when it cannot be loaded", async () => {
      const view = await mountDashboard()
      expect(view.text()).toContain('111 ml')

      down = true
      await pill(view, 'Blas').trigger('click')
      await flushPromises()

      expect(view.text()).not.toContain('111 ml')
      expect(view.find('[role="alert"]').text()).toContain(
        'No se han podido cargar los datos de Blas',
      )

      down = false
      await view.find('[role="alert"] button').trigger('click')
      await flushPromises()

      expect(view.find('[role="alert"]').exists()).toBe(false)
      expect(view.text()).toContain('222 ml')
    })

    it('loads the remaining baby after leaving the current one', async () => {
      await mountDashboard()
      const babies = useBabiesStore()

      await babies.leave()
      expect(babies.timeline).toEqual([])
      expect(babies.growthMeasurements).toEqual([])
      expect(babies.dataMissing).toBe(true)
    })

    async function tryToLeave(error: unknown) {
      const view = await mountDashboard()
      vi.mocked(apiClient.delete).mockRejectedValue(error)
      const press = async (key: string) => {
        const label = i18n.global.t(`dashboard.babySettings.${key}`)
        await view
          .findAll('button')
          .find((button) => button.text() === label)!
          .trigger('click')
        await flushPromises()
      }
      ;(view.vm as unknown as { openSheet: (sheet: string) => void }).openSheet('settings')
      await flushPromises()
      await press('leaveBaby')
      await press('leaveConfirmYes')
      return view.text()
    }

    it('offers to delete the baby only to the last person looking after it', async () => {
      const prompt = i18n.global.t('dashboard.babySettings.deleteBabyPrompt')
      const sole = { isAxiosError: true, response: { status: 422, data: {} } }
      expect(await tryToLeave(sole)).toContain(prompt)
    })

    it('does not take a connection problem while leaving for being the last one', async () => {
      const text = await tryToLeave(offline)
      expect(text).toContain('Sin conexión')
      expect(text).not.toContain(i18n.global.t('dashboard.babySettings.deleteBabyPrompt'))
    })

    it('sends an emptied growth field as empty, so the old value goes away', async () => {
      const view = await mountDashboard()
      vi.mocked(apiClient.put).mockResolvedValue(ok({ data: {} }))
      const vm = view.vm as unknown as {
        openGrowthEdit: (measurement: unknown) => void
        growthWeightKg: string
        onSubmitGrowth: () => Promise<void>
      }
      vm.openGrowthEdit({ id: 3, measured_at: '2026-12-01', weight_grams: 5555, height_cm: 58 })
      vm.growthWeightKg = ''
      await vm.onSubmitGrowth()

      expect(apiClient.put).toHaveBeenCalledWith(
        '/babies/1/growth-measurements/3',
        expect.objectContaining({ weight_grams: null, height_cm: 58 }),
        expect.anything(),
      )
    })
  })

  describe('logging, editing and deleting', () => {
    const offline = Object.assign(new Error('Network Error'), { isAxiosError: true })
    const breastfeed = (id: number, side: string, at: Date, notes: string | null = null) => {
      const entry = feed(id, 1, at, 0)
      return {
        ...entry,
        data: {
          ...entry.data,
          type: 'pecho',
          side,
          milk_type: 'leche',
          amount_ml: null,
          ended_at: new Date(at.getTime() + 600_000).toISOString(),
          notes,
        },
      }
    }
    const anHourAgo = () => new Date(Date.now() - 3_600_000)
    const growth = (id: number) => ({
      id,
      baby_id: 1,
      measured_at: `2026-12-0${id}`,
      weight_grams: 4000 + id,
      height_cm: 55.5,
      head_circumference_cm: null,
      weight_percentile: null,
      height_percentile: null,
      notes: id === 9 ? 'En la revisión' : null,
    })

    function serve(timeline: unknown[], extra: Record<string, unknown> = {}) {
      vi.mocked(apiClient.get).mockImplementation(async (url) => {
        if (url === '/babies') return ok({ data: [ana] })
        if (url.endsWith('/bootstrap')) return ok(bootstrap(timeline, extra))
        return ok({ data: null })
      })
    }

    const button = (view: VueWrapper, text: string) =>
      view.findAll('button').find((candidate) => candidate.text() === text)!
    const openSheet = async (view: VueWrapper, sheet: string) => {
      ;(view.vm as unknown as { openSheet: (sheet: string) => void }).openSheet(sheet)
      await flushPromises()
    }

    it('starts a feed on the other breast and says which one was last', async () => {
      serve([breastfeed(1, 'izquierdo', anHourAgo())])
      vi.mocked(apiClient.post).mockRejectedValue(offline)
      const view = await mountDashboard()
      await openSheet(view, 'feed')

      expect(view.text()).toContain('La última toma de pecho fue con el izquierdo.')
      await button(view, '+ Añadir una nota').trigger('click')
      await view.get('#feed-notes').setValue('  Se ha quedado dormida  ')
      await view.get('#feed-notes').element.closest('form')!.requestSubmit()
      await flushPromises()

      expect(apiClient.post).toHaveBeenCalledWith(
        '/babies/1/feeds',
        expect.objectContaining({
          type: 'pecho',
          side: 'derecho',
          notes: 'Se ha quedado dormida',
        }),
        expect.anything(),
      )
      // Sin conexión y todo: se ve, con su nota, y se puede abrir para cambiarla.
      expect(view.text()).toContain('Pecho (Derecho)')
      const card = view.findAll('button').find((b) => b.text().includes('Se ha quedado dormida'))!
      await card.trigger('click')
      await flushPromises()
      expect(view.get<HTMLTextAreaElement>('#feed-notes').element.value).toBe(
        'Se ha quedado dormida',
      )
      expect(view.text()).not.toContain('La última toma de pecho fue')
    })

    it('keeps the note when a sleep is finished from its card', async () => {
      const started = anHourAgo().toISOString()
      const sleep = { id: 4, baby_id: 1, started_at: started, ended_at: null, notes: 'En el carro' }
      serve([{ type: 'sleep', at: started, data: sleep }])
      vi.mocked(apiClient.put).mockResolvedValue(ok({ data: { ...sleep, ended_at: started } }))
      const view = await mountDashboard()

      await button(view, 'Finalizar').trigger('click')
      expect(apiClient.put).toHaveBeenCalledWith(
        '/babies/1/sleeps/4',
        expect.objectContaining({ notes: 'En el carro' }),
        expect.anything(),
      )
    })

    it('brings back a deleted log with "Deshacer"', async () => {
      const entry = breastfeed(1, 'izquierdo', anHourAgo(), 'Con hipo')
      serve([entry])
      vi.mocked(apiClient.delete).mockResolvedValue(ok({}))
      vi.mocked(apiClient.post).mockResolvedValue(ok({ data: { ...entry.data, id: 2 } }))
      const view = await mountDashboard()
      await view.get('button[aria-label="Borrar"]').trigger('click')
      await flushPromises()
      expect(view.text()).not.toContain('Con hipo')

      const toast = useToastStore()
      expect(toast).toMatchObject({ message: 'Toma eliminada.', action: { label: 'Deshacer' } })
      toast.runAction()
      await flushPromises()

      expect(toast.message).toBe('Recuperado.')
      expect(view.text()).toContain('Con hipo')
      expect(apiClient.post).toHaveBeenCalledWith(
        '/babies/1/feeds',
        expect.objectContaining({ side: 'izquierdo', notes: 'Con hipo' }),
        expect.anything(),
      )
    })

    describe('opened from an invite link', () => {
      afterEach(() => window.history.replaceState(null, '', '/'))

      it('offers to join with the code already in place, and cleans the URL', async () => {
        window.history.replaceState(null, '', '/#invitacion=BBBB2222')
        serve([])
        const view = await mountDashboard()

        expect(window.location.hash).toBe('')
        expect(view.text()).toContain('Te han invitado a cuidar de un bebé')
        expect(view.get<HTMLInputElement>('#add-invite-code').element.value).toBe('BBBB2222')
        expect(view.findComponent(BabyOnboardingWizard).exists()).toBe(false)
        expect(apiClient.post).not.toHaveBeenCalled()

        vi.mocked(apiClient.post).mockResolvedValue(ok({ data: { ...ana, id: 2, name: 'Leo' } }))
        await view.get('#add-invite-code').element.closest('form')!.requestSubmit()
        await flushPromises()
        expect(apiClient.post).toHaveBeenCalledWith('/babies/join', { invite_code: 'BBBB2222' })
        expect(view.text()).toContain('Hoy con Leo')
      })

      it('has nothing to offer to someone already caring for that baby', async () => {
        window.history.replaceState(null, '', `/#invitacion=${ana.invite_code}`)
        serve([])
        const view = await mountDashboard()
        expect(view.find('#add-invite-code').exists()).toBe(false)
      })
    })

    it('shows the latest growth measurements, and all of them on request', async () => {
      serve([], { growth_measurements: { data: [9, 8, 7, 6, 5].map(growth) } })
      const view = await mountDashboard()

      expect(view.text()).toContain('4,01 kg')
      expect(view.text()).toContain('55,5 cm')
      expect(view.text()).toContain('En la revisión')
      expect(view.text()).toContain('7/12/2026')
      expect(view.text()).not.toContain('6/12/2026')

      await button(view, 'Ver todas (5)').trigger('click')
      expect(view.text()).toContain('5/12/2026')
    })

    it('lets the name be set or changed after creating the baby', async () => {
      serve([])
      vi.mocked(apiClient.put).mockResolvedValue(ok({ data: {} }))
      const view = await mountDashboard()
      await view.get('button[aria-label="Ajustes del bebé"]').trigger('click')
      await flushPromises()

      // Ya ha nacido: la fecha prevista no pinta nada.
      expect(view.find('#baby-due-date').exists()).toBe(false)
      await view.get('#baby-name').setValue(' Ana María ')
      await view.get('#baby-name').element.closest('form')!.requestSubmit()
      await flushPromises()

      expect(apiClient.put).toHaveBeenCalledWith(
        '/babies/1',
        { name: 'Ana María', sex: null, birth_date: '2026-09-01', due_date: null },
        expect.anything(),
      )
      expect(view.text()).toContain('Hoy con Ana María')
    })
  })

  describe('browsing a past day', () => {
    it('says the day could not be loaded instead of "nothing logged", and offers a retry', async () => {
      let down = false
      vi.mocked(apiClient.get).mockImplementation(async (url, config) => {
        if (down) throw Object.assign(new Error('Network Error'), { isAxiosError: true })
        if (url === '/babies') return ok({ data: [ana] })
        if (url.endsWith('/bootstrap')) return ok(bootstrap([feed(1, 1, new Date(), 111)]))
        const { date } = config?.params as { date: string }
        const day = new Date(`${date}T12:00:00`)
        return ok({ data: [feed(2, 1, day, 333)] })
      })
      const view = await mountDashboard()

      down = true
      view.findComponent(DailyRhythm).vm.$emit('prev')
      await flushPromises()

      expect(view.findComponent(DailyRhythm).text()).toContain('No se ha podido cargar ese día.')
      expect(view.text()).not.toContain('Todavía no hay nada registrado ese día')
      expect(view.findComponent(TodaySummary).exists()).toBe(false)

      down = false
      await view
        .findAll('button')
        .find((button) => button.text() === 'Reintentar')!
        .trigger('click')
      await flushPromises()

      expect(view.text()).toContain('333 ml')
    })

    it('shows it offline when the loaded timeline already covers it', async () => {
      const yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      yesterday.setHours(12, 0, 0, 0)
      const before = new Date(yesterday)
      before.setDate(before.getDate() - 1)
      vi.mocked(apiClient.get).mockImplementation(async (url) => {
        if (url === '/babies') return ok({ data: [ana] })
        if (url.endsWith('/bootstrap'))
          return ok(bootstrap([feed(2, 1, yesterday, 444), feed(1, 1, before, 555)]))
        throw Object.assign(new Error('Network Error'), { isAxiosError: true })
      })
      const view = await mountDashboard()

      view.findComponent(DailyRhythm).vm.$emit('prev')
      await flushPromises()

      expect(view.text()).toContain('444 ml')
      expect(view.text()).not.toContain('555 ml')
      expect(view.text()).not.toContain('No se ha podido cargar ese día')
    })
  })
})
