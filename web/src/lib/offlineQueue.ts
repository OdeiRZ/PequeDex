import type { Contraction, TimelineEntry } from '@/stores/babies'

// Registro sin conexión: si al crear una toma, un sueño, un pañal o una
// temperatura no hay red, el registro se guarda en esta cola (en el
// propio móvil, localStorage - unos pocos KB, sin servicios externos) y
// se envía solo al volver la conexión. Cada uno lleva un `client_uuid`
// generado aquí: si un envío llega al servidor pero la respuesta se
// pierde, el reintento no lo duplica (ver CreatesIdempotently en la API).
// Además de crear, se puede "Finalizar" sin conexión un sueño o una toma
// ya guardados (QueuedUpdate): se reenvía como PUT al volver la red.
// Editar y borrar tomas, sueños, pañales y temperaturas también es "local
// primero" (ver QueuedUpdate), y también las contracciones, que se cronometran
// justo donde peor cobertura suele haber. Las opciones de la cuenta, los ajustes del bebé y las
// ediciones de crecimiento, vacunas y vitamina D van en otra cola (lib/pendingWrites.ts).

export type QueuedLogType = 'feed' | 'sleep' | 'diaper_change' | 'temperature' | 'contraction'

export interface QueuedLog {
  clientUuid: string
  /** Id negativo provisional para la entrada de la línea temporal. */
  tempId: number
  babyId: number
  type: QueuedLogType
  payload: Record<string, unknown>
  queuedAt: string
  /** Ya se intentó enviar alguna vez: aunque no llegara respuesta (tiempo agotado,
   * corte), puede que el servidor lo tenga guardado. */
  attempted?: boolean
  /** Borrado por el usuario después de un intento de envío. No se ve, pero sigue en la
   * cola: hay que averiguar si llegó a guardarse para borrarlo también del servidor. */
  discarded?: boolean
  /** Cambiado después de un intento de envío: si el servidor ya lo tenía, el reenvío
   * devuelve la versión antigua y hay que mandar el cambio aparte. */
  editedAfterAttempt?: boolean
}

export const OFFLINE_QUEUE_KEY = 'pequedex.offlineQueue'
export const OFFLINE_UPDATES_KEY = 'pequedex.offlineUpdates'

/** Cambio pendiente sobre un registro ya guardado en el servidor:
 * `put` (p.ej. finalizar un sueño en curso, con el PUT completo listo
 * para enviar) o `delete`. Uno por registro: el último gana. */
export interface QueuedUpdate {
  babyId: number
  type: QueuedLogType
  targetId: number
  /** Ausente en lo guardado antes de existir los borrados: es un put. */
  action?: 'put' | 'delete'
  payload: Record<string, unknown>
  queuedAt: string
}

export function isPendingDelete(
  updates: QueuedUpdate[],
  babyId: number,
  type: QueuedLogType,
  id: number,
): boolean {
  return updates.some(
    (u) => u.action === 'delete' && u.babyId === babyId && u.type === type && u.targetId === id,
  )
}

const ENDPOINTS: Record<QueuedLogType, string> = {
  feed: 'feeds',
  sleep: 'sleeps',
  diaper_change: 'diaper-changes',
  temperature: 'temperatures',
  contraction: 'contractions',
}

export function endpointFor(log: Pick<QueuedLog, 'babyId' | 'type'>): string {
  return `/babies/${log.babyId}/${ENDPOINTS[log.type]}`
}

export function updateEndpoint(update: Pick<QueuedUpdate, 'babyId' | 'type' | 'targetId'>): string {
  return `/babies/${update.babyId}/${ENDPOINTS[update.type]}/${update.targetId}`
}

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): KeyValueStorage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function loadQueue(storage: KeyValueStorage | null = defaultStorage()): QueuedLog[] {
  try {
    const parsed = JSON.parse(storage?.getItem(OFFLINE_QUEUE_KEY) ?? '[]')
    return Array.isArray(parsed) ? (parsed as QueuedLog[]) : []
  } catch {
    return []
  }
}

export function loadUpdates(storage: KeyValueStorage | null = defaultStorage()): QueuedUpdate[] {
  try {
    const parsed = JSON.parse(storage?.getItem(OFFLINE_UPDATES_KEY) ?? '[]')
    return Array.isArray(parsed) ? (parsed as QueuedUpdate[]) : []
  } catch {
    return []
  }
}

export function saveUpdates(
  updates: QueuedUpdate[],
  storage: KeyValueStorage | null = defaultStorage(),
) {
  try {
    storage?.setItem(OFFLINE_UPDATES_KEY, JSON.stringify(updates))
  } catch {
    // Sin almacenamiento la cola vive solo hasta recargar.
  }
}

/** Aplica a una lista de la línea temporal los cambios pendientes de ese
 * bebé (p.ej. un sueño ya finalizado sin conexión), para que el sondeo
 * no los deshaga antes de enviarse. */
export function withPendingUpdates(
  timeline: TimelineEntry[],
  updates: QueuedUpdate[],
  babyId: number,
): TimelineEntry[] {
  const mine = updates.filter((u) => u.babyId === babyId)
  if (mine.length === 0) return timeline
  return timeline.flatMap((entry) => {
    const update = mine.find((u) => u.type === entry.type && u.targetId === entry.data.id)
    if (!update) return [entry]
    if (update.action === 'delete') return []
    return [{ ...entry, data: { ...entry.data, ...update.payload } } as TimelineEntry]
  })
}

/** Quita de una lista plana (pañales, temperaturas) lo ya borrado sin
 * conexión y todavía por enviar. */
export function withoutPendingDeletes<T extends { id: number }>(
  items: T[],
  updates: QueuedUpdate[],
  babyId: number,
  type: QueuedLogType,
): T[] {
  return items.filter((item) => !isPendingDelete(updates, babyId, type, item.id))
}

/** Lo mismo para una lista plana (pañales, temperaturas): sin lo borrado y con
 * lo editado sin conexión ya aplicado, para que un refresco del servidor no
 * deshaga un cambio que todavía está por enviar. */
export function withPendingChanges<T extends { id: number }>(
  items: T[],
  updates: QueuedUpdate[],
  babyId: number,
  type: QueuedLogType,
): T[] {
  const mine = updates.filter((u) => u.babyId === babyId && u.type === type)
  if (mine.length === 0) return items
  return items.flatMap((item) => {
    const update = mine.find((u) => u.targetId === item.id)
    if (!update) return [item]
    if (update.action === 'delete') return []
    return [{ ...item, ...update.payload }]
  })
}

export function saveQueue(queue: QueuedLog[], storage: KeyValueStorage | null = defaultStorage()) {
  try {
    storage?.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue))
  } catch {
    // Sin almacenamiento la cola vive solo hasta recargar.
  }
}

export function newClientUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // Respaldo para navegadores sin randomUUID (contexto no seguro).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

/** Sin respuesta del servidor (sin red, caída, tiempo agotado) - no un
 * error de validación ni de permisos, que sí traen respuesta. */
export function isNetworkError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const e = error as { isAxiosError?: boolean; response?: unknown; code?: string }
  return e.isAxiosError === true && e.response === undefined && e.code !== 'ERR_CANCELED'
}

/** Un fallo que NO es un rechazo del servidor sobre el contenido: sin red, petición
 * cortada, sesión caducada (401), tiempo agotado (408), límite de peticiones (429) o un
 * error del servidor (5xx, a menudo pasajero). Tampoco un 403 o 404 que no viene de la
 * API: la plataforma contesta así, en HTML o texto, mientras el servicio no está
 * disponible. El registro se conserva en la cola y se reenvía; solo un 4xx de la propia
 * API (400, 404, 409, 410, 413, 422...) lo descarta. */
export function isRetryableError(error: unknown): boolean {
  if (isNetworkError(error) || (error as { code?: string } | null)?.code === 'ERR_CANCELED')
    return true
  const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response
  const status = response?.status
  if (status === undefined) return false
  if (status === 403 || status === 404) return typeof response?.data === 'string'
  return status === 401 || status === 408 || status === 429 || status >= 500
}

/** La entrada provisional de la línea temporal para un registro en cola,
 * con la misma forma que la que devolvería el servidor. */
export function pendingEntry(log: QueuedLog): TimelineEntry {
  const p = log.payload
  const base = {
    id: log.tempId,
    baby_id: log.babyId,
    user_id: 0,
    notes: (p.notes as string | null | undefined) ?? null,
  }
  if (log.type === 'feed') {
    return {
      type: 'feed',
      at: p.started_at as string,
      pending: log.clientUuid,
      data: {
        ...base,
        type: p.type as 'pecho' | 'biberon' | 'solido',
        side: (p.side as 'izquierdo' | 'derecho' | 'ambos' | undefined) ?? null,
        milk_type: (p.milk_type as 'calostro' | 'leche' | undefined) ?? null,
        amount_ml: (p.amount_ml as number | undefined) ?? null,
        started_at: p.started_at as string,
        ended_at: (p.ended_at as string | null | undefined) ?? null,
      },
    }
  }
  if (log.type === 'sleep') {
    return {
      type: 'sleep',
      at: p.started_at as string,
      pending: log.clientUuid,
      data: {
        ...base,
        started_at: p.started_at as string,
        ended_at: (p.ended_at as string | null | undefined) ?? null,
      },
    }
  }
  if (log.type === 'diaper_change') {
    return {
      type: 'diaper_change',
      at: p.changed_at as string,
      pending: log.clientUuid,
      data: {
        ...base,
        changed_at: p.changed_at as string,
        type: p.type as 'mojado' | 'sucio' | 'ambos',
        residue_color: (p.residue_color as never) ?? null,
        size: (p.size as never) ?? null,
      },
    }
  }
  return {
    type: 'temperature',
    at: p.measured_at as string,
    pending: log.clientUuid,
    data: {
      ...base,
      measured_at: p.measured_at as string,
      celsius: p.celsius as number,
      method: (p.method as never) ?? null,
    },
  }
}

/** Lo contrario de `pendingEntry`: los datos con los que volver a crear un registro tal
 * como se ve (para "Deshacer" un borrado). Los campos que no van con su tipo se omiten:
 * la API rechaza, por ejemplo, un biberón con lado. */
export function payloadOf(entry: TimelineEntry): Record<string, unknown> {
  const { notes } = entry.data
  if (entry.type === 'feed') {
    const { type, side, milk_type, amount_ml, started_at, ended_at } = entry.data
    return {
      type,
      side: side ?? undefined,
      milk_type: milk_type ?? undefined,
      amount_ml: amount_ml ?? undefined,
      started_at,
      ended_at,
      notes,
    }
  }
  if (entry.type === 'sleep') {
    const { started_at, ended_at } = entry.data
    return { started_at, ended_at, notes }
  }
  if (entry.type === 'diaper_change') {
    const { changed_at, type, residue_color, size } = entry.data
    return { changed_at, type, residue_color, size, notes }
  }
  const { measured_at, celsius, method } = entry.data
  return { measured_at, celsius, method, notes }
}

/** Añade a una lista de la línea temporal las entradas en cola de ese
 * bebé que todavía no estén (ordenadas por fecha, la más reciente
 * primero, igual que la del servidor). Un envío sin respuesta pudo guardarse
 * igualmente: si la lista del servidor ya trae ese registro (mismo
 * `client_uuid`) se pinta solo el de la cola, que tiene los últimos cambios, y si
 * se borró mientras tanto, ninguno de los dos. */
export function withPendingEntries(
  timeline: TimelineEntry[],
  queue: QueuedLog[],
  babyId: number,
): TimelineEntry[] {
  const mine = queue.filter((log) => log.babyId === babyId && log.type !== 'contraction')
  if (mine.length === 0) return timeline

  const queued = new Set(mine.map((log) => log.clientUuid))
  const confirmed = timeline.filter((entry) => {
    const uuid = entry.pending ?? (entry.data as { client_uuid?: string | null }).client_uuid
    return !uuid || !queued.has(uuid)
  })
  const pending = mine.filter((log) => !log.discarded).map(pendingEntry)
  return [...confirmed, ...pending].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  )
}

/** Lo mismo para la lista de contracciones, que va aparte de la línea temporal. Se puede
 * aplicar sobre una lista que ya las lleve: las que salieron de la cola se quitan. */
export function withPendingContractions(
  contractions: Contraction[],
  queue: QueuedLog[],
  updates: QueuedUpdate[],
  babyId: number,
): Contraction[] {
  const mine = queue.filter((log) => log.babyId === babyId && log.type === 'contraction')
  const queued = new Set(mine.map((log) => log.clientUuid))
  const saved = withPendingChanges(contractions, updates, babyId, 'contraction').filter(
    (contraction) => contraction.id > 0 && !queued.has(contraction.client_uuid ?? ''),
  )
  const pending = mine
    .filter((log) => !log.discarded)
    .map((log) => ({ id: log.tempId, baby_id: log.babyId, user_id: null, ...log.payload }))
  return [...saved, ...(pending as Contraction[])].sort(
    (a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime(),
  )
}
