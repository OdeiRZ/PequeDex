import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ConfirmDeleteButton from '@/components/ConfirmDeleteButton.vue'
import { i18n } from '@/i18n'

describe('ConfirmDeleteButton', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    i18n.global.locale.value = 'es'
  })
  afterEach(() => vi.useRealTimers())

  const mountButton = () =>
    mount(ConfirmDeleteButton, {
      props: { label: 'Eliminar vacuna' },
      global: { plugins: [i18n] },
    })

  it('borra solo con el segundo toque', async () => {
    const wrapper = mountButton()
    await wrapper.trigger('click')
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.text()).toBe('Toca otra vez para borrar')

    await wrapper.trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(wrapper.text()).toBe('Eliminar vacuna')
  })

  it('se arrepiente solo si no llega el segundo toque', async () => {
    const wrapper = mountButton()
    await wrapper.trigger('click')
    vi.advanceTimersByTime(4000)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toBe('Eliminar vacuna')
  })
})
