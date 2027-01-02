import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SessionsSection from '@/components/SessionsSection.vue'
import { apiClient } from '@/lib/api'
import { useToastStore } from '@/stores/toast'
import { i18n } from '@/i18n'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  }
})

const session = (id: number, device_name: string | null, current = false) => ({
  id,
  device_name,
  last_used_at: '2027-01-01T10:00:00Z',
  current,
})

describe('SessionsSection', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
    vi.mocked(apiClient.get).mockReset()
    vi.mocked(apiClient.delete).mockReset().mockResolvedValue({})
  })

  async function mountOpen(sessions: unknown[]) {
    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: sessions } })
    const wrapper = mount(SessionsSection, {
      global: { plugins: [i18n], directives: { press: {} } },
    })
    expect(apiClient.get).not.toHaveBeenCalled()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    return wrapper
  }

  it('lists the devices when unfolded, this one first and without a close button', async () => {
    const wrapper = await mountOpen([
      session(2, 'Safari · iPhone'),
      session(3, null),
      session(1, 'Chrome · Android', true),
    ])
    const rows = wrapper.findAll('li').map((row) => row.text())
    expect(rows[0]).toContain('Chrome · Android')
    expect(rows[0]).toContain('Este dispositivo')
    expect(wrapper.findAll('li')[0]!.find('button').exists()).toBe(false)
    expect(rows[1]).toMatch(/Safari · iPhone.*Último uso: 1 ene 2027/)
    expect(rows[2]).toContain('Dispositivo sin identificar')
  })

  it('closes one on the second tap, and lists the rest again', async () => {
    const wrapper = await mountOpen([session(1, 'Uno', true), session(2, 'Safari · iPhone')])
    const close = () => wrapper.get('li button')
    expect(close().attributes('aria-label')).toBe('Cerrar la sesión de Safari · iPhone')

    await close().trigger('click')
    expect(apiClient.delete).not.toHaveBeenCalled()
    expect(close().text()).toBe('¿Seguro?')

    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [session(1, 'Uno', true)] } })
    await close().trigger('click')
    await flushPromises()
    expect(apiClient.delete).toHaveBeenCalledWith('/user/sessions/2')
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(useToastStore().message).toBe('Sesión cerrada.')
  })

  it('closes all the others at once when there are several', async () => {
    const wrapper = await mountOpen([session(1, 'Uno', true), session(2, 'Dos'), session(3, null)])
    const all = () => wrapper.findAll('button').pop()!
    await all().trigger('click')
    await all().trigger('click')
    await flushPromises()
    expect(apiClient.delete).toHaveBeenCalledWith('/user/sessions')
  })

  it('offers to try again when they cannot be loaded', async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error('offline'))
    const wrapper = mount(SessionsSection, { global: { plugins: [i18n] } })
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('No se han podido cargar las sesiones.')

    vi.mocked(apiClient.get).mockResolvedValue({ data: { data: [session(1, 'Uno', true)] } })
    await wrapper.findAll('button').pop()!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('li')).toHaveLength(1)
  })
})
