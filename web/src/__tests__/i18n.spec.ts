import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// test-setup.ts ya trae el inglés cargado: aquí se parte de una copia nueva del módulo.
async function freshI18n() {
  vi.resetModules()
  return await import('@/i18n')
}

describe('i18n', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    localStorage.clear()
    document.documentElement.lang = 'es'
  })

  it('brings the English texts only when they are needed', async () => {
    const { i18n, loadLocale } = await freshI18n()
    expect(i18n.global.te('common.loading', 'en')).toBe(false)

    await loadLocale('es')
    expect(i18n.global.te('common.loading', 'en')).toBe(false)

    await loadLocale('en')
    expect(i18n.global.te('common.loading', 'en')).toBe(true)
  })

  it('changes the language, the page attribute and what is remembered', async () => {
    const { getStoredLocale, i18n, setLocale } = await freshI18n()
    const spanish = i18n.global.t('common.loading')

    await setLocale('en')

    expect(i18n.global.t('common.loading')).not.toBe(spanish)
    expect(getStoredLocale()).toBe('en')
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('en'))
  })
})
