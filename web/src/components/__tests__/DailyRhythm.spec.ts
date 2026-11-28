import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DailyRhythm from '@/components/DailyRhythm.vue'
import { i18n } from '@/i18n'
import type { TimelineEntry } from '@/stores/babies'

function feed(startedAt: string, endedAt: string | null): TimelineEntry {
  return {
    type: 'feed',
    at: startedAt,
    data: {
      id: 1,
      baby_id: 1,
      user_id: 1,
      type: endedAt ? 'pecho' : 'biberon',
      side: endedAt ? 'derecho' : null,
      milk_type: null,
      amount_ml: endedAt ? null : 90,
      started_at: startedAt,
      ended_at: endedAt,
      notes: null,
    },
  }
}

function mountRhythm(
  timeline: TimelineEntry[],
  isToday: boolean,
  extra: Record<string, unknown> = {},
) {
  return mount(DailyRhythm, {
    props: {
      timeline,
      enabledCategories: ['feed', 'sleep', 'diaper'],
      day: '2026-10-20',
      isToday,
      isBirthDay: false,
      dateLocale: 'es-ES',
      ...extra,
    },
    global: { plugins: [i18n] },
  })
}

describe('DailyRhythm', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'es'
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 20, 6, 0))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('draws a feed with a duration from its start to its end, like a sleep', () => {
    // 3:00 a 3:36 = 2,5 % del día; una toma sin duración sigue siendo una marca.
    const wrapper = mountRhythm(
      [feed('2026-10-20T03:00:00', '2026-10-20T03:36:00'), feed('2026-10-20T05:00:00', null)],
      true,
    )
    const marks = wrapper.findAll('button[aria-label^="Toma"]')
    expect(marks).toHaveLength(2)
    const interval = marks.find((m) => m.attributes('aria-label')?.includes('–'))
    expect(interval?.attributes('style')).toContain('width: 2.5%')
    expect(interval?.attributes('aria-label')).toBe('Toma 03:00–03:36')
  })

  it('marks "now" only on today', () => {
    const today = mountRhythm([feed('2026-10-20T05:00:00', null)], true)
    const now = today.find('[data-testid="rhythm-now"]')
    expect(now.exists()).toBe(true)
    expect(now.attributes('style')).toContain('left: 25%')

    // La etiqueta va debajo, en la fila de las horas; a las 6:00 "6h" queda
    // pegada y se oculta.
    const label = today.find('[data-testid="rhythm-now-label"]')
    expect(label.text()).toBe('ahora')
    expect(label.attributes('style')).toContain('left: 25%')
    const sixAm = today.findAll('span').find((s) => s.text() === '6h')
    expect(sixAm?.attributes('style')).toContain('display: none')

    const pastDay = mountRhythm([feed('2026-10-20T05:00:00', null)], false)
    expect(pastDay.find('[data-testid="rhythm-now"]').exists()).toBe(false)
    expect(pastDay.find('[data-testid="rhythm-now-label"]').exists()).toBe(false)
  })

  describe('day picker', () => {
    // feedback.tap() lee el perfil del usuario desde un store.
    beforeEach(() => setActivePinia(createPinia()))

    // Hoy simulado: 20/10/2026.
    it('offers the day shown, capped between the birth date and today', () => {
      const wrapper = mountRhythm([], false, { minDay: '2026-09-01' })
      const input = wrapper.find<HTMLInputElement>('[data-testid="rhythm-day-picker"]')

      expect(input.element.value).toBe('2026-10-20')
      expect(input.attributes('min')).toBe('2026-09-01')
      expect(input.attributes('max')).toBe('2026-10-20')
      expect(input.attributes('aria-label')).toBe('Elegir un día')
    })

    it('shows a calendar icon next to the title so it reads as pressable, hidden from screen readers', () => {
      const wrapper = mountRhythm([], false)

      const icon = wrapper.find('[data-testid="rhythm-day-picker-icon"]')
      expect(icon.exists()).toBe(true)
      expect(icon.attributes('aria-hidden')).toBe('true')
    })

    it('emits select with the picked day', async () => {
      const wrapper = mountRhythm([], true, { minDay: '2026-09-01' })

      await wrapper.find('[data-testid="rhythm-day-picker"]').setValue('2026-09-15')

      expect(wrapper.emitted('select')).toEqual([['2026-09-15']])
    })

    it.each([
      ['empty (cleared)', ''],
      ['the day already shown', '2026-10-20'],
      ['a day in the future', '2026-10-25'],
      ['a day before the birth date', '2026-08-31'],
    ])('ignores %s', async (_label, value) => {
      const wrapper = mountRhythm([], true, { minDay: '2026-09-01' })

      await wrapper.find('[data-testid="rhythm-day-picker"]').setValue(value)

      expect(wrapper.emitted('select')).toBeUndefined()
    })

    it('puts the input back on the shown day when it rejects the value', async () => {
      const wrapper = mountRhythm([], true, { minDay: '2026-09-01' })
      const input = wrapper.find('[data-testid="rhythm-day-picker"]')

      await input.setValue('2026-08-31')

      expect((input.element as HTMLInputElement).value).toBe('2026-10-20')
    })
  })
})
