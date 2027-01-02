import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import ActivityHeatmap from '@/components/ActivityHeatmap.vue'
import { i18n } from '@/i18n'

const cells = Array.from({ length: 7 }, (_, dayOfWeek) =>
  Array.from({ length: 24 }, (_, hour) => ({
    dayOfWeek,
    hour,
    count: dayOfWeek === 0 && hour === 3 ? 4 : 0,
  })),
).flat()

let wrapper: VueWrapper

function mountHeatmap() {
  i18n.global.locale.value = 'es'
  wrapper = mount(ActivityHeatmap, {
    props: { cells, dateLocale: 'es-ES' },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  return wrapper
}

afterEach(() => wrapper.unmount())

describe('ActivityHeatmap', () => {
  it('es una sola parada del tabulador y dentro se va con las flechas', async () => {
    mountHeatmap()
    expect(wrapper.findAll('button[tabindex="0"]')).toHaveLength(1)

    const first = wrapper.get<HTMLElement>('[data-cell="0-0"]')
    first.element.focus()
    await first.trigger('keydown', { key: 'ArrowRight' })
    await wrapper.get('[data-cell="0-1"]').trigger('keydown', { key: 'ArrowDown' })

    expect((document.activeElement as HTMLElement).dataset.cell).toBe('1-1')
    expect(wrapper.findAll('button[tabindex="0"]')).toHaveLength(1)

    await wrapper.get('[data-cell="1-1"]').trigger('keydown', { key: 'End' })
    expect((document.activeElement as HTMLElement).dataset.cell).toBe('1-23')
  })

  it('cada celda dice su día, su hora y cuántos registros tiene', async () => {
    mountHeatmap()
    const cell = wrapper.get('[data-cell="0-3"]')

    expect(cell.attributes('aria-label')).toContain('lunes')
    await cell.trigger('click')
    expect(wrapper.get('[role="status"]').text()).toBe(cell.attributes('aria-label'))
  })
})
