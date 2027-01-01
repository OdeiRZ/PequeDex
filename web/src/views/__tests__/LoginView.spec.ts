import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, type AxiosResponse } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import LoginView from '@/views/LoginView.vue'
import { i18n } from '@/i18n'
import { apiClient } from '@/lib/api'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }
})

describe('LoginView', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
  })

  it.each([
    [422, 'Email o contraseña incorrectos.'],
    [429, 'Demasiados intentos seguidos'],
    [500, 'El servidor no responde'],
    [undefined, 'Sin conexión'],
  ])('explains a failed login (%s)', async (status, message) => {
    vi.mocked(apiClient.post).mockRejectedValue(
      new AxiosError(
        'fallo',
        undefined,
        undefined,
        undefined,
        status === undefined ? undefined : ({ status, data: {} } as AxiosResponse),
      ),
    )
    const names = ['dashboard', 'register', 'forgot-password']
    const router = createRouter({
      history: createMemoryHistory(),
      routes: names.map((name) => ({ path: `/${name}`, name, component: { template: '<div />' } })),
    })
    const wrapper = mount(LoginView, {
      global: { plugins: [router, i18n], directives: { press: {} } },
    })

    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').text()).toContain(message)
  })
})
