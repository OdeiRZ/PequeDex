import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { inviteCodeFrom, inviteHash } from '@/lib/inviteLink'
import { installViewTransitions } from '@/lib/viewTransition'

declare module 'vue-router' {
  interface RouteMeta {
    requiresAuth?: boolean
    guestOnly?: boolean
    /** Clave del texto con el título de la pestaña (App.vue); sin ella, solo "PequeDex". */
    title?: string
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  // Cada pantalla empieza por arriba; al volver atrás, donde se estaba.
  scrollBehavior: (to, from, saved) => saved ?? (to.path === from.path ? false : { top: 0 }),
  routes: [
    {
      path: '/',
      name: 'dashboard',
      component: () => import('@/views/DashboardView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/bienvenida',
      name: 'welcome',
      component: () => import('@/views/WelcomeView.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
      meta: { title: 'auth.login.title', guestOnly: true },
    },
    {
      path: '/register',
      name: 'register',
      component: () => import('@/views/RegisterView.vue'),
      meta: { title: 'auth.register.title', guestOnly: true },
    },
    {
      path: '/forgot-password',
      name: 'forgot-password',
      component: () => import('@/views/ForgotPasswordView.vue'),
      meta: { title: 'auth.forgotPassword.title', guestOnly: true },
    },
    {
      path: '/reset-password',
      name: 'reset-password',
      component: () => import('@/views/ResetPasswordView.vue'),
      meta: { title: 'auth.resetPassword.title', guestOnly: true },
    },
    {
      // El enlace del correo de confirmación: se abre con o sin sesión (a veces
      // en otro dispositivo), así que sin `requiresAuth` ni `guestOnly`.
      path: '/verify-email',
      name: 'verify-email',
      component: () => import('@/views/VerifyEmailView.vue'),
      meta: { title: 'auth.verifyEmail.title' },
    },
    {
      path: '/contracciones',
      name: 'contractions',
      component: () => import('@/views/ContractionsView.vue'),
      meta: { title: 'contractions.title', requiresAuth: true },
    },
    {
      path: '/sonidos',
      name: 'sounds',
      component: () => import('@/views/SoundsView.vue'),
      meta: { title: 'sounds.title', requiresAuth: true },
    },
    {
      path: '/estadisticas',
      name: 'stats',
      component: () => import('@/views/StatsView.vue'),
      meta: { title: 'stats.title', requiresAuth: true },
    },
    {
      path: '/vacunas',
      name: 'vaccinations',
      component: () => import('@/views/VaccinationsView.vue'),
      meta: { title: 'vaccinations.title', requiresAuth: true },
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
      meta: { title: 'notFound.title' },
    },
  ],
})

router.beforeEach((to) => {
  const auth = useAuthStore()
  // Un enlace de invitación vale con y sin sesión: sin ella lleva al registro con el
  // código puesto, y con ella a unirse desde el panel (ver DashboardView.vue).
  const invite = inviteCodeFrom(to)
  const hash = invite ? inviteHash(invite) : ''

  if (!auth.isAuthenticated && (to.meta.requiresAuth || (to.name === 'welcome' && invite))) {
    return { name: invite ? 'register' : 'welcome', hash }
  }

  if (to.meta.guestOnly && auth.isAuthenticated) {
    return { name: 'dashboard', hash }
  }
})

// Fundido entre pantallas (lib/viewTransition.ts). Después del guard de sesión:
// una redirección no llega a empezar ninguna transición.
installViewTransitions(router)

// Cada pantalla salvo el Dashboard se descarga aparte la primera vez que
// se abre (`() => import(...)` arriba). Si esa descarga falla - justo
// tras un despliegue, o con mala conexión -, vue-router cancela la
// navegación sin avisar y el enlace "no hace nada" hasta recargar
// (visto en vivo al abrir Vacunas recién activadas). En vez de eso, se
// carga la pantalla de destino con una navegación normal del navegador.
// Una sola vez por destino y minuto, para no entrar en bucle si el
// fichero sigue sin estar disponible.
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|Loading chunk/i
const RELOAD_GUARD_KEY = 'pequedex.chunkReload'

export function shouldReloadAfterChunkError(
  message: string,
  target: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null,
  now: number = Date.now(),
): boolean {
  if (!CHUNK_ERROR.test(message)) return false
  try {
    const previous = JSON.parse(storage?.getItem(RELOAD_GUARD_KEY) ?? 'null') as {
      target: string
      at: number
    } | null
    if (previous && previous.target === target && now - previous.at < 60_000) return false
    storage?.setItem(RELOAD_GUARD_KEY, JSON.stringify({ target, at: now }))
  } catch {
    // sin almacenamiento: se recarga igualmente (sin freno)
  }
  return true
}

router.onError((error: Error, to) => {
  const target = router.resolve(to).href
  let storage: Storage | null = null
  try {
    storage = window.sessionStorage
  } catch {
    storage = null
  }
  if (shouldReloadAfterChunkError(error.message, target, storage)) {
    window.location.assign(target)
  }
})

export default router
