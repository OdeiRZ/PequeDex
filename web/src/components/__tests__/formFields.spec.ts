import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ChipRadioGroup from '@/components/ChipRadioGroup.vue'
import NotesField from '@/components/NotesField.vue'
import StepperField from '@/components/StepperField.vue'
import { i18n } from '@/i18n'

beforeEach(() => {
  setActivePinia(createPinia())
  i18n.global.locale.value = 'es'
})

describe('StepperField', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function mountStepper(props: Record<string, unknown> = {}) {
    const wrapper = mount(StepperField, {
      props: {
        id: 'amount',
        modelValue: '30',
        step: 10,
        min: 1,
        max: 60,
        fallback: 0,
        decreaseLabel: 'Restar',
        increaseLabel: 'Sumar',
        'onUpdate:modelValue': (modelValue: string) => wrapper.setProps({ modelValue }),
        ...props,
      },
    })
    const button = (label: string) => wrapper.get(`button[aria-label="${label}"]`)
    const value = () => wrapper.get('input').element.value
    return { wrapper, button, value }
  }

  it('works from the keyboard or a screen reader, which click without pressing', async () => {
    const { button, value } = mountStepper()
    await button('Sumar').trigger('click')
    expect(value()).toBe('40')
  })

  it('counts a tap once, although it is both a press and a click', async () => {
    const { button, value } = mountStepper()
    await button('Sumar').trigger('pointerdown')
    await button('Sumar').trigger('pointerup')
    await button('Sumar').trigger('click')
    expect(value()).toBe('40')
  })

  it('repeats while held, stays within its limits and stops on release', async () => {
    const { button, value } = mountStepper()
    await button('Sumar').trigger('pointerdown')
    await vi.advanceTimersByTimeAsync(3000)
    expect(value()).toBe('60')
    await button('Sumar').trigger('pointerup')

    await button('Restar').trigger('pointerdown')
    await button('Restar').trigger('pointerup')
    await vi.advanceTimersByTimeAsync(3000)
    expect(value()).toBe('50')
  })

  it('never goes below the minimum, and comes back to a round step', async () => {
    const { button, value } = mountStepper({ modelValue: '10' })
    await button('Restar').trigger('click')
    expect(value()).toBe('1')
    await button('Sumar').trigger('click')
    expect(value()).toBe('10')
  })

  it('keeps its decimals, starting from the fallback when the field is empty', async () => {
    const { button, value } = mountStepper({
      modelValue: '',
      step: 0.1,
      min: 34,
      max: 43,
      decimals: 1,
      fallback: 37,
    })
    await button('Sumar').trigger('click')
    await button('Sumar').trigger('click')
    expect(value()).toBe('37.2')
  })
})

describe('ChipRadioGroup', () => {
  function mountGroup() {
    const Host = {
      components: { ChipRadioGroup },
      data: () => ({
        size: '',
        options: ['', '1', '2'].map((value) => ({ value, label: value || 'Sin indicar' })),
      }),
      template: '<ChipRadioGroup v-model="size" :options="options" aria-label="Talla" />',
    }
    const wrapper = mount(Host, { attachTo: document.body })
    const radios = () => wrapper.findAll<HTMLElement>('[role="radio"]')
    const checked = () => radios().map((radio) => radio.attributes('aria-checked') === 'true')
    return { wrapper, radios, checked }
  }

  it('is a named radio group with a single tab stop', () => {
    const { wrapper, radios } = mountGroup()
    expect(wrapper.attributes()).toMatchObject({ role: 'radiogroup', 'aria-label': 'Talla' })
    expect(radios().map((radio) => radio.attributes('tabindex'))).toEqual(['0', '-1', '-1'])
    wrapper.unmount()
  })

  it('moves the choice and the focus with the arrow keys, wrapping around', async () => {
    const { wrapper, radios, checked } = mountGroup()
    radios()[0]!.element.focus()
    await wrapper.trigger('keydown', { key: 'ArrowRight' })
    expect(checked()).toEqual([false, true, false])
    expect(document.activeElement).toBe(radios()[1]!.element)
    await wrapper.trigger('keydown', { key: 'End' })
    await wrapper.trigger('keydown', { key: 'ArrowDown' })
    expect(checked()).toEqual([true, false, false])
    await wrapper.trigger('keydown', { key: 'ArrowLeft' })
    expect(checked()).toEqual([false, false, true])
    wrapper.unmount()
  })

  it('chooses by tap and ignores the option already chosen', async () => {
    const { wrapper, radios, checked } = mountGroup()
    await radios()[2]!.trigger('click')
    await radios()[2]!.trigger('click')
    expect(checked()).toEqual([false, false, true])
    const group = wrapper.findComponent('[role="radiogroup"]') as VueWrapper
    expect(group.emitted('update:modelValue')).toEqual([['2']])
    wrapper.unmount()
  })
})

describe('NotesField', () => {
  const mountNotes = (modelValue: string) =>
    mount(NotesField, {
      attachTo: document.body,
      props: { id: 'notes', modelValue },
      global: { plugins: [i18n] },
    })

  it('stays folded until asked for, and then takes the focus', async () => {
    const wrapper = mountNotes('')
    expect(wrapper.find('textarea').exists()).toBe(false)
    await wrapper.get('button').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
    await wrapper.get('textarea').setValue('Ha escupido un poco')
    expect(wrapper.emitted('update:modelValue')).toEqual([['Ha escupido un poco']])
    wrapper.unmount()
  })

  it('opens unfolded when there is already a note', () => {
    const wrapper = mountNotes('Con fiebre')
    expect(wrapper.get('textarea').element.value).toBe('Con fiebre')
    wrapper.unmount()
  })
})
