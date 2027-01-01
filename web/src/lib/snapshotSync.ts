import type { Pinia } from 'pinia'
import { buildSnapshot, clearSnapshot, loadSnapshot, saveSnapshot } from '@/lib/snapshot'
import { useAuthStore } from '@/stores/auth'
import { useBabiesStore } from '@/stores/babies'

/** Tiempo que se espera tras el último cambio antes de guardar la foto:
 * serializar unas decenas de KB en cada cambio de estado no merece la pena. */
export const SNAPSHOT_DEBOUNCE_MS = 1500

/**
 * Mantiene al día la foto del Dashboard (lib/snapshot.ts) mientras se usa
 * la app. Mientras lo que se ve todavía es la foto anterior sin refrescar
 * (`hydratedFromSnapshot`) guarda igual, pero sin renovar su fecha: así un
 * registro hecho en ese rato no se pierde y, si el servidor no responde,
 * lo caducado sigue caducando.
 */
export function startSnapshotSync(pinia: Pinia): void {
  const auth = useAuthStore(pinia)
  const babies = useBabiesStore(pinia)
  let timer: ReturnType<typeof setTimeout> | undefined

  const save = () => {
    if (!auth.token) {
      clearSnapshot()
      return
    }
    // Sin bebé (se salió del último, o se borró): que no reaparezca al reabrir.
    if (babies.current === null) {
      if (babies.babies.length === 0) clearSnapshot()
      return
    }
    // Recién cambiado de bebé y sin sus datos todavía: guardar esto dejaría una foto
    // vacía que al reabrir sin conexión pasaría por "no hay nada registrado".
    if (babies.dataMissing) return

    // Mientras se ve todavía la foto anterior (el servidor aún no ha contestado,
    // con la API dormida pueden ser 30 s) los cambios del usuario SÍ se guardan:
    // si no, un registro hecho en ese rato se perdía de la copia al salir de la
    // app. Conserva la fecha original, para que no se renueve lo que caduca.
    const savedAt = babies.hydratedFromSnapshot ? loadSnapshot(auth.token)?.savedAt : undefined
    if (babies.hydratedFromSnapshot && savedAt === undefined) return

    saveSnapshot(
      buildSnapshot(
        auth.token,
        auth.user,
        babies.babies,
        babies.current.id,
        babies.snapshotData(),
        savedAt,
      ),
    )
  }

  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      save()
    }, SNAPSHOT_DEBOUNCE_MS)
  }

  // Al salir de la app (otra app, móvil bloqueado) el sistema congela los
  // temporizadores o descarta la página: un cambio de hace menos de 1,5 s
  // no llegaba a guardarse y al volver se veía la lista sin lo último
  // registrado. Si hay un guardado pendiente, se hace en ese momento.
  const flush = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    save()
  }

  // `sync`: sin ello la suscripción avisa en el siguiente tick, y un cambio
  // seguido de inmediato por la salida de la app no se habría marcado aún
  // como pendiente.
  auth.$subscribe(schedule, { detached: true, flush: 'sync' })
  babies.$subscribe(schedule, { detached: true, flush: 'sync' })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })
  // visibilitychange no siempre salta al descartar la página (iOS/Safari).
  window.addEventListener('pagehide', flush)
}
