import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import ResetPasswordView from '../ResetPasswordView.vue'

async function submitFrom(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/reset-password', component: ResetPasswordView },
      { path: '/login', name: 'login', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  window.location.hash = path.split('#')[1] ?? ''

  const reset = vi.spyOn(useAuthStore(), 'resetPassword').mockResolvedValue(undefined)
  const wrapper = mount(ResetPasswordView, { global: { plugins: [router, i18n] } })
  for (const input of wrapper.findAll('input')) await input.setValue('clave-nueva-123')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  return reset.mock.calls[0]![0]
}

describe('ResetPasswordView', () => {
  beforeEach(() => setActivePinia(createPinia()))
  afterEach(() => {
    window.location.hash = ''
  })

  it('takes the token and the email from the fragment, even with a "+" in the email', async () => {
    const sent = await submitFrom('/reset-password#token=abc123&email=ana%2Bbebe%40example.com')

    expect(sent).toMatchObject({ token: 'abc123', email: 'ana+bebe@example.com' })
  })

  it('still accepts the links already sent, with both in the query', async () => {
    const sent = await submitFrom('/reset-password?token=abc123&email=ana%2Bbebe%40example.com')

    expect(sent).toMatchObject({ token: 'abc123', email: 'ana+bebe@example.com' })
  })
})
