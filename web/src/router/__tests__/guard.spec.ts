import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'

async function visit(path: string, loggedIn: boolean) {
  const auth = useAuthStore()
  // Por una ruta que no mira la sesión: si no, repetir destino no navegaría.
  await router.push('/no-existe')
  auth.token = loggedIn ? 'abc' : null
  await router.push(path)
  const { name, hash } = router.currentRoute.value
  return { name, hash }
}

describe('router guard', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('sends each person to their side of the login', async () => {
    expect(await visit('/estadisticas', false)).toEqual({ name: 'welcome', hash: '' })
    expect(await visit('/login', true)).toEqual({ name: 'dashboard', hash: '' })
  })

  it.each(['/#invitacion=AAAA1111', '/bienvenida#invitacion=AAAA1111'])(
    'takes an invite link to the sign-up form, keeping the code (%s)',
    async (path) => {
      const hash = '#invitacion=AAAA1111'
      expect(await visit(path, false)).toEqual({ name: 'register', hash })
    },
  )

  it.each(['/#invitacion=AAAA1111', '/register?invite_code=AAAA1111'])(
    'takes it to the dashboard when already logged in (%s)',
    async (path) => {
      const hash = '#invitacion=AAAA1111'
      expect(await visit(path, true)).toEqual({ name: 'dashboard', hash })
    },
  )
})
