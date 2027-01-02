import axios from 'axios'
import { i18n } from '@/i18n'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'

// Token lives in localStorage (not an httpOnly cookie): the SPA and the API
// are on different domains with free-tier hosting, so cookie-based Sanctum
// auth would fight with browsers' third-party cookie restrictions. Bearer
// tokens sidestep that at the cost of being readable by any script on the
// page (XSS risk) - an accepted tradeoff for a portfolio project with no
// sensitive financial/health data, revisited if that ever changes.
export const TOKEN_STORAGE_KEY = 'pequedex_token'

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY)
}

export function storeToken(token: string): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token)
}

let sessionRequests = new AbortController()

/** Además de olvidar el token, cancela lo que siga en camino: una respuesta que llega
 * después de cerrar la sesión volvía a llenar los stores con los datos de esa cuenta. */
export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY)
  sessionRequests.abort()
  sessionRequests = new AbortController()
}

// Axios has no default timeout (waits forever) - reported live: leaving a
// tab open for an hour, then saving a feed/diaper/etc, hung on "Guardando"
// with no error and no way out short of leaving the section or reloading
// (both of which abort the pending request, and the save had actually
// gone through server-side by then). A stale TCP connection revived after
// long inactivity can go silently dead instead of erroring, so the
// browser waits on the OS's own multi-minute timeout instead of ever
// rejecting the promise this app's own try/catch/finally could react to.
// 45s comfortably covers Render's free-tier cold start (the API waking up
// after a while asleep, same case common.loadError already names for the
// initial page load) while still failing a truly dead connection in a
// bounded time instead of hanging indefinitely.
const REQUEST_TIMEOUT_MS = 45_000

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:8000/api',
  timeout: REQUEST_TIMEOUT_MS,
})

apiClient.interceptors.request.use((config) => {
  config.signal ??= sessionRequests.signal

  const token = getStoredToken()

  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }

  // El idioma de la app, para que los errores del API (validación, etc.)
  // salgan en él y no siempre en español. `Accept-Language` es una cabecera
  // "segura" para CORS: no añade ninguna petición previa.
  config.headers['Accept-Language'] = i18n.global.locale.value

  return config
})

// A 401 on an authenticated request means the token Sanctum issued has
// expired or been revoked server-side - without this, the stored token
// stayed in place and every subsequent request kept 401ing silently, with
// no indication the user needed to log in again. Only reacts when a token
// was actually attached (guards login/register's own failures, which are
// 422s anyway, from ever going through this path), and only when it is the
// token still in use: el 401 tardío de una sesión ya cerrada no echa a quien
// acaba de entrar.
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const token = getStoredToken()
    if (
      axios.isAxiosError(error) &&
      error.response?.status === 401 &&
      token !== null &&
      error.config?.headers.Authorization === `Bearer ${token}`
    ) {
      useAuthStore().clearSession()
      router.push({ name: 'login' })
    }

    return Promise.reject(error)
  },
)

/**
 * Every save handler in the app used to catch any failure - a rejected
 * 422 validation ("la hora de fin debe ser posterior a la hora de
 * inicio") exactly the same as a dropped connection - and show one fixed
 * "revisa tu conexión" toast regardless, which actively lied about *why*
 * the save failed. The backend's FormRequests already return a real,
 * specific Spanish message per field (see `messages()` on each
 * Store/Update*Request) - this surfaces it instead of discarding it.
 * Returns null for anything that isn't a 422 (network failure, 500,
 * auth), so the caller's own generic fallback still covers those.
 */
export function extractValidationMessage(error: unknown): string | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 422) {
    return null
  }

  const errors = error.response.data?.errors as Record<string, string[]> | undefined
  const firstFieldMessage = errors ? Object.values(errors)[0]?.[0] : undefined

  return firstFieldMessage ?? error.response.data?.message ?? null
}

/**
 * El mensaje para un fallo que no es culpa de lo escrito: sin conexión, demasiados
 * intentos seguidos o el servidor caído. `null` si no es ninguno de ellos, y entonces
 * decide quien llama (validación, contraseña incorrecta...). Sin esto, el login decía
 * "contraseña incorrecta" también sin cobertura o con la API despertando.
 */
export function connectionErrorMessage(error: unknown): string | null {
  if (!axios.isAxiosError(error)) return null
  const { t } = i18n.global
  if (!error.response) return t('common.networkError')
  if (error.response.status === 429) return t('common.tooManyRequests')
  if (error.response.status >= 500) return t('common.serverError')
  return null
}

/** El motivo concreto que se pueda dar (conexión, límite o validación) o `fallback`. */
export function requestErrorMessage(error: unknown, fallback: string): string {
  return connectionErrorMessage(error) ?? extractValidationMessage(error) ?? fallback
}
