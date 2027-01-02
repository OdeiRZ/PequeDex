import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import InviteCodePanel from '@/components/InviteCodePanel.vue'
import { useBabiesStore, type Baby } from '@/stores/babies'
import { useToastStore } from '@/stores/toast'
import { i18n } from '@/i18n'

describe('InviteCodePanel', () => {
  const writeText = vi.fn()
  const share = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'es'
    writeText.mockReset().mockResolvedValue(undefined)
    share.mockReset().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { language: 'es', clipboard: { writeText }, share })
  })
  afterEach(() => vi.unstubAllGlobals())

  function mountPanel(babyName: string | null = 'Ana') {
    const router = createRouter({
      history: createMemoryHistory('/PequeDex/'),
      routes: [{ path: '/register', name: 'register', component: { template: '<div />' } }],
    })
    const wrapper = mount(InviteCodePanel, {
      props: { code: 'AAAA1111', babyName },
      global: { plugins: [router, i18n] },
    })
    const press = async (text: string) => {
      await wrapper
        .findAll('button')
        .find((button) => button.text() === text)!
        .trigger('click')
      await flushPromises()
    }
    return { wrapper, press }
  }

  it('copies the code, and says so when it cannot', async () => {
    const { press } = mountPanel()
    await press('Copiar')
    expect(writeText).toHaveBeenCalledWith('AAAA1111')
    expect(useToastStore().message).toBe('Código copiado.')

    writeText.mockRejectedValue(new Error('denied'))
    await press('Copiar')
    expect(useToastStore().type).toBe('error')
  })

  it('shares a link that already carries the code', async () => {
    const { press } = mountPanel()
    await press('Compartir')
    expect(share).toHaveBeenCalledWith({
      title: 'PequeDex',
      text: 'Únete al diario de Ana en PequeDex con el código AAAA1111.',
      url: `${window.location.origin}/PequeDex/register?invite_code=AAAA1111`,
    })
  })

  it('does not mention a name the baby does not have yet', async () => {
    const { press } = mountPanel(null)
    await press('Compartir')
    expect(share.mock.calls[0]![0].text).toBe(
      'Únete al diario de nuestro bebé en PequeDex con el código AAAA1111.',
    )
  })

  it('asks before replacing the code, because the old one stops working', async () => {
    const babies = useBabiesStore()
    babies.current = { id: 1 } as Baby
    const regenerate = vi.spyOn(babies, 'regenerateInviteCode').mockResolvedValue(undefined)
    const { wrapper, press } = mountPanel()

    await press('Generar otro')
    expect(wrapper.get('[role="alert"]').text()).toContain('dejará de funcionar')
    expect(regenerate).not.toHaveBeenCalled()

    await press('Cancelar')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    await press('Generar otro')
    await press('Generar otro código')
    expect(regenerate).toHaveBeenCalledOnce()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })
})
