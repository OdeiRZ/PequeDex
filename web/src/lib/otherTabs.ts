import { getStoredToken, TOKEN_STORAGE_KEY } from '@/lib/api'
import { OFFLINE_QUEUE_KEY, OFFLINE_UPDATES_KEY } from '@/lib/offlineQueue'
import { PENDING_WRITES_KEY } from '@/lib/pendingWrites'

interface OtherTabsHandlers {
  /** La sesión con la que trabaja esta pestaña. */
  currentToken: () => string | null
  /** Otra pestaña ha cambiado la cola de registros. */
  onQueues: () => void
  /** Otra pestaña ha cambiado la cola de ajustes y ediciones. */
  onWrites: () => void
  /** Otra pestaña ha cerrado la sesión, o ha entrado otra cuenta. */
  onSession: () => void
}

/** Las colas y la sesión están en localStorage, que comparten todas las pestañas, pero cada
 * una las lleva en memoria: sin enterarse de lo que hace la otra, la última en guardar
 * borraba lo que hubiera apuntado la primera. Devuelve cómo dejar de escuchar. */
export function watchOtherTabs(handlers: OtherTabsHandlers): () => void {
  const onStorage = (event: StorageEvent) => {
    // `key` es null si se vació el almacenamiento entero.
    const is = (key: string) => event.key === null || event.key === key
    if (is(TOKEN_STORAGE_KEY) && getStoredToken() !== handlers.currentToken()) {
      handlers.onSession()
      return
    }
    if (is(OFFLINE_QUEUE_KEY) || is(OFFLINE_UPDATES_KEY)) handlers.onQueues()
    if (is(PENDING_WRITES_KEY)) handlers.onWrites()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
