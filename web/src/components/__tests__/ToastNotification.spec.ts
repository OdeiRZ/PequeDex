import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ToastNotification from '@/components/ToastNotification.vue'
import { useToastStore } from '@/stores/toast'

function mountToast() {
  setActivePinia(createPinia())

  return { wrapper: mount(ToastNotification), toast: useToastStore() }
}

describe('ToastNotification', () => {
  it('renders nothing when there is no message', () => {
    const { wrapper } = mountToast()

    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('shows the current toast message from the store', async () => {
    const { wrapper, toast } = mountToast()

    toast.show('Guardado.')
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[role="status"]').text()).toBe('Guardado.')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('offers the action, if any, as a button', async () => {
    const { wrapper, toast } = mountToast()
    const run = vi.fn()

    toast.show('Toma eliminada.', 'success', { label: 'Deshacer', run })
    await wrapper.vm.$nextTick()
    await wrapper.get('button').trigger('click')

    expect(run).toHaveBeenCalledOnce()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })
})
