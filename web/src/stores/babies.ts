import { defineStore } from 'pinia'
import type { AxiosRequestConfig } from 'axios'
import { apiClient, getStoredToken } from '@/lib/api'
import { getStoredActiveBabyId, storeActiveBabyId } from '@/lib/activeBaby'
import type { StatsExportPayload } from '@/lib/stats'
import type { GrowthReferenceCurves } from '@/lib/growthReference'
import { ALERTS_WINDOW_DAYS } from '@/lib/dailyAlerts'
import { loadSnapshot } from '@/lib/snapshot'
import type { PendingWrite } from '@/lib/pendingWrites'
import { parseDateOnly } from '@/lib/localDate'
import { usePendingWritesStore } from './pendingWrites'
import {
  endpointFor,
  isRetryableError,
  loadQueue,
  loadUpdates,
  newClientUuid,
  payloadOf,
  pendingEntry,
  saveQueue,
  saveUpdates,
  updateEndpoint,
  withPendingEntries,
  withPendingUpdates,
  withPendingChanges,
  withPendingContractions,
  type QueuedLog,
  type QueuedLogType,
  type QueuedUpdate,
} from '@/lib/offlineQueue'

// REGISTRO LOCAL PRIMERO. Altas, "Finalizar" y borrados de tomas, sueños, pañales,
// temperaturas y contracciones se guardan en el propio móvil (la cola de lib/offlineQueue.ts) y
// se ven en la pantalla AL INSTANTE; el envío al servidor va por detrás. Antes se
// intentaba primero la red (con 7 s de espera): con wifi sin internet, datos sin
// cobertura o la API de Render despertando, la pantalla se quedaba ~7 s con el
// botón activo y sin ningún aviso, y solo después pasaba a "pendiente" (medido con
// un navegador real: 7,4 s). Los tests solo simulaban un corte instantáneo, que
// era el único caso que iba bien.
//
// Se mantiene lo bueno de esperar al servidor: tras guardar en local, se le da
// este margen para contestar. Si dice que no (p. ej. una hora de fin anterior a la
// de inicio) el error llega al formulario como siempre; si no ha contestado a
// tiempo, el registro queda "pendiente de enviar" y sigue enviándose por detrás.
const SYNC_GRACE_MS = 1_500

// Cuánto espera CADA petición del envío en segundo plano antes de soltarla y
// reintentar en el siguiente sondeo (15 s). 20 s da margen a que Render despierte
// la API (arranque en frío) sin dejar el envío colgado indefinidamente si la
// conexión está muerta. Es seguro reintentar: las altas llevan `client_uuid` (el
// servidor no duplica), las ediciones son PUT y borrar algo ya borrado cuenta como
// éxito.
const FLUSH_REQUEST_TIMEOUT_MS = 20_000

/** Vueltas máximas del envío en un mismo ciclo (entran registros nuevos mientras tanto). */
const MAX_FLUSH_PASSES = 10

// Estado del envío, fuera del estado reactivo del store: el envío en curso, los
// registros cuyo guardado está esperando el veredicto del servidor, y los errores
// que el servidor ha dado a esos registros. Ligado a la instancia del store (no a
// una variable global del módulo) para que un envío colgado de una no contamine a
// otra: en los tests, o si la app recrease el store.
interface FlushState {
  inFlight: Promise<{ sent: number; rejected: number }> | null
  /** Corta las peticiones del envío en curso (ver abortStuckFlush). */
  controller: AbortController | null
  /** Cuándo empezó el envío en curso. */
  startedAt: number
  awaitingVerdict: Set<string>
  verdictErrors: Map<string, unknown>
}

const flushStates = new WeakMap<object, FlushState>()

/** La petición de la línea temporal en curso, por store (ver fetchTimeline). */
interface TimelineRequest {
  babyId: number
  force: boolean
  promise: Promise<void>
}
const timelineRequests = new WeakMap<object, TimelineRequest>()

// Cuenta lo que sale de la cola (enviado o descartado). Si cambia mientras se
// pide la lista al servidor, esa respuesta pudo generarse antes de que el
// servidor guardara el último envío y, al aplicarla, haría desaparecer ese
// registro unos segundos: se vuelve a pedir la lista completa en cuanto llega.
let queueDrainEpoch = 0

// Qué `client_uuid` tenía cada id provisional que ya salió de la cola: un formulario
// abierto antes de ese envío sigue apuntando al provisional (ver `updateUnsent`).
const leftTheQueue = new Map<number, string>()

// Negativos, para no chocar con los del servidor, y nunca repetidos aunque se creen dos
// registros en el mismo milisegundo.
let lastTempId = 0
function nextTempId(): number {
  lastTempId = Math.min(-Date.now(), lastTempId - 1)
  return lastTempId
}

/** El mismo cambio, no otro posterior sobre el mismo registro (ese tiene otro `queuedAt`,
 * o es un borrado hecho en el mismo milisegundo). */
function isSameUpdate(a: QueuedUpdate, b: QueuedUpdate): boolean {
  return (
    a.type === b.type &&
    a.targetId === b.targetId &&
    a.queuedAt === b.queuedAt &&
    a.action === b.action
  )
}

/** `store` es el propio objeto del store (`this` en las acciones): único por instancia de Pinia. */
function flushStateOf(store: object): FlushState {
  let state = flushStates.get(store)
  if (!state) {
    state = {
      inFlight: null,
      controller: null,
      startedAt: 0,
      awaitingVerdict: new Set(),
      verdictErrors: new Map(),
    }
    flushStates.set(store, state)
  }
  return state
}

export type BabySex = 'nino' | 'nina'

export interface Baby {
  id: number
  name: string | null
  due_date: string | null
  birth_date: string | null
  sex: BabySex | null
  /** Comunidad autónoma - decide la plantilla de vacunas. */
  region: Region | null
  vaccinations_enabled: boolean
  invite_code: string
  water_broke_at: string | null
}

export type Region =
  | 'andalucia'
  | 'aragon'
  | 'asturias'
  | 'baleares'
  | 'canarias'
  | 'cantabria'
  | 'castilla_la_mancha'
  | 'castilla_y_leon'
  | 'cataluna'
  | 'ceuta'
  | 'comunidad_valenciana'
  | 'extremadura'
  | 'galicia'
  | 'la_rioja'
  | 'madrid'
  | 'melilla'
  | 'murcia'
  | 'navarra'
  | 'pais_vasco'

export interface Vaccination {
  id: number
  baby_id: number
  user_id: number | null
  /** Clave de la plantilla; null en las añadidas a mano. */
  code: string | null
  name: string
  age_label: string | null
  due_date: string | null
  given_at: string | null
  optional: boolean
  notes: string | null
  /** De plantilla y cambiada a mano: se conserva al cambiar de comunidad. */
  edited: boolean
  /** Fecha prevista puesta a mano: no se recalcula con la de nacimiento. */
  due_date_edited: boolean
}

export interface VaccinationTemplateInfo {
  source: string
  year: number
  /** false = sin comunidad indicada: se usa el calendario común. */
  region_specific: boolean
}

export interface Checkup {
  id: number
  baby_id: number
  user_id: number | null
  scheduled_at: string
  reason: string | null
  notes: string | null
}

export interface SaveVaccinationPayload {
  name: string
  due_date: string | null
  given_at: string | null
  notes: string | null
}

export interface SaveCheckupPayload {
  scheduled_at: string
  reason: string | null
  notes: string | null
}

export type FeedType = 'pecho' | 'biberon' | 'solido'
export type FeedSide = 'izquierdo' | 'derecho' | 'ambos'
export type MilkType = 'calostro' | 'leche'
export type DiaperType = 'mojado' | 'sucio' | 'ambos'
export type DiaperResidueColor = 'verde' | 'amarillo' | 'marron' | 'meconio'
export type DiaperSize = '0' | '1' | '2' | '3' | '4' | '5' | '6+'

export interface Feed {
  id: number
  baby_id: number
  user_id: number | null
  type: FeedType
  side: FeedSide | null
  milk_type: MilkType | null
  amount_ml: number | null
  started_at: string
  ended_at: string | null
  notes: string | null
}

export interface Sleep {
  id: number
  baby_id: number
  user_id: number | null
  started_at: string
  ended_at: string | null
  notes: string | null
}

export interface DiaperChange {
  id: number
  baby_id: number
  user_id: number | null
  changed_at: string
  type: DiaperType
  residue_color: DiaperResidueColor | null
  size: DiaperSize | null
  notes: string | null
}

/** Lo que trae la lista de pañales recientes (modo `compact` del API): solo
 * lo que usan los avisos del Dashboard. */
export type RecentDiaperChange = Pick<DiaperChange, 'id' | 'baby_id' | 'changed_at' | 'type'>

export type TemperatureMethod = 'axila' | 'recto' | 'oido' | 'frente'

export interface Temperature {
  id: number
  baby_id: number
  user_id: number | null
  measured_at: string
  celsius: number
  method: TemperatureMethod | null
  notes: string | null
}

export interface GrowthMeasurement {
  id: number
  baby_id: number
  user_id: number | null
  measured_at: string
  weight_grams: number | null
  height_cm: number | null
  head_circumference_cm: number | null
  notes: string | null
  weight_percentile: number | null
  height_percentile: number | null
  head_circumference_percentile: number | null
}

export interface VitaminDSchedule {
  id: number
  baby_id: number
  enabled: boolean
  start_date: string
  end_date: string
}

export interface VitaminDDose {
  id: number
  baby_id: number
  date: string
  given: boolean
}

export type MilestoneCategory = 'sonrisa' | 'diente' | 'pasos' | 'palabra' | 'otro'

export interface MilestoneLike {
  id: number
  name: string
  avatar: string | null
}

export interface Milestone {
  id: number
  baby_id: number
  user_id: number | null
  achieved_at: string
  title: string
  category: MilestoneCategory | null
  description: string | null
  photo_path: string | null
  photo_url: string | null
  liked_by: MilestoneLike[]
}

export interface SleepPrediction {
  has_enough_data: boolean
  sample_size: number
  minimum_sample_size: number
  average_sleep_duration_minutes: number | null
  average_wake_window_minutes: number | null
  /** Número de ventana del día usado (1 = la primera tras la noche), o
   * null si se usó la media de todas. */
  window_number: number | null
  /** Ventana orientativa por edad (min/max en minutos), o null. */
  age_reference: { min: number; max: number } | null
  /** `based_on`: wake_window_by_number | average_wake_window |
   * age_reference (sin datos propios) | average_sleep_duration. */
  prediction: {
    type: 'wake_up' | 'next_sleep'
    at: string
    /** Rango habitual (percentil 20-80 de lo reciente); null con pocos datos. */
    range?: PredictionRange | null
    based_on: string
  } | null
}

export interface PredictionRange {
  from: string
  to: string
}

/** Cuerpo de GET /babies/{id}/bootstrap: cada sección es la respuesta
 * completa de su endpoint individual. `vaccinations`/`checkups` solo
 * vienen si están activadas para el bebé. */
type BootstrapResult =
  { status: 'unchanged' } | { status: 'fresh'; body: BootstrapResponse; etag: string | null }

/** Petición del arranque ya lanzada (ver startEarlyBootstrap). */
export interface EarlyBootstrap {
  babyId: number
  result: Promise<{ ok: true; value: BootstrapResult } | { ok: false }>
}

interface BootstrapResponse {
  timeline: { data: TimelineEntry[] }
  /** Huella de la línea temporal, para el primer sondeo condicional. */
  timeline_etag?: string | null
  growth_measurements: { data: GrowthMeasurement[] }
  milestones: { data: Milestone[] }
  sleep_prediction: { data: SleepPrediction }
  feed_prediction: { data: FeedPrediction }
  vitamin_d_schedule: { data: VitaminDSchedule | null; recent_doses: VitaminDDose[] }
  temperatures: { data: Temperature[] }
  recent_diaper_changes: { data: DiaperChange[] }
  vaccinations?: { data: Vaccination[]; template: VaccinationTemplateInfo | null }
  checkups?: { data: Checkup[] }
}

export interface FeedPrediction {
  has_enough_data: boolean
  sample_size: number
  minimum_sample_size: number
  average_gap_minutes: number | null
  prediction: {
    type: 'next_feed'
    at: string
    range?: PredictionRange | null
    based_on: string
  } | null
}

export interface Contraction {
  id: number
  baby_id: number
  user_id: number | null
  started_at: string
  ended_at: string | null
  intensity: 0 | 1 | 2
  /** El de la cola sin conexión, si se apuntó así (ver lib/offlineQueue.ts). */
  client_uuid?: string | null
}

/** `pending`: el `client_uuid` de un registro creado sin conexión que
 * todavía está en la cola (lib/offlineQueue.ts), sin guardar en el
 * servidor. Ausente en las entradas normales. */
export type TimelineEntry =
  | { type: 'feed'; at: string; data: Feed; pending?: string }
  | { type: 'sleep'; at: string; data: Sleep; pending?: string }
  | { type: 'diaper_change'; at: string; data: DiaperChange; pending?: string }
  | { type: 'temperature'; at: string; data: Temperature; pending?: string }

interface CreateTemperaturePayload {
  measured_at: string
  celsius: number
  method?: TemperatureMethod | null
  notes?: string | null
}

interface CreateFeedPayload {
  type: FeedType
  side?: FeedSide
  milk_type?: MilkType
  amount_ml?: number
  started_at: string
  ended_at?: string | null
  notes?: string | null
}

interface CreateSleepPayload {
  started_at: string
  ended_at?: string | null
  notes?: string | null
}

interface CreateDiaperChangePayload {
  changed_at: string
  type: DiaperType
  residue_color?: DiaperResidueColor | null
  size?: DiaperSize | null
  notes?: string | null
}

interface CreateGrowthMeasurementPayload {
  measured_at: string
  weight_grams?: number | null
  height_cm?: number | null
  head_circumference_cm?: number | null
  notes?: string | null
}

interface CreateMilestonePayload {
  achieved_at: string
  title: string
  category?: MilestoneCategory | null
  description?: string | null
  photo?: File | null
}

interface UpdateMilestonePayload {
  achieved_at: string
  title: string
  category?: MilestoneCategory | null
  description?: string | null
  photo?: File | null
  removePhoto?: boolean
}

interface UpdateBabyPayload {
  name?: string | null
  due_date?: string | null
  birth_date?: string | null
  sex?: BabySex | null
  water_broke_at?: string | null
}

interface UpdateContractionPayload {
  started_at: string
  ended_at: string | null
  intensity: 0 | 1 | 2
}

interface BabiesState {
  current: Baby | null
  /** Every baby this caregiver has - almost always just one, but a second
   * pregnancy while an older child is already being tracked means more
   * than one at once. `current` is always one of these (or null). */
  babies: Baby[]
  timeline: TimelineEntry[]
  /** A single calendar day's worth of entries, for the "Ritmo" day
   * navigator - separate from `timeline` (which is always "most recent
   * N overall", live-polled while the dashboard is open) so browsing to
   * a previous day doesn't fight with that poll overwriting it. */
  dayTimeline: TimelineEntry[]
  /** El último día pedido para `dayTimeline`, por si hay que volver a leerlo. */
  dayTimelineDate: string | null
  growthMeasurements: GrowthMeasurement[]
  /** Curvas de percentiles de la OMS para el sexo del bebé actual (las
   * bandas de las gráficas de Crecimiento). `null` sin sexo/fecha de
   * nacimiento, o mientras no se han pedido. */
  growthReference: GrowthReferenceCurves | null
  milestones: Milestone[]
  sleepPrediction: SleepPrediction | null
  feedPrediction: FeedPrediction | null
  contractions: Contraction[]
  /** The baby's whole history of each, for `StatsView.vue` - unlike
   * `timeline`/`dayTimeline` (bounded to "most recent N" or a single
   * day), stats like "franja más habitual" (and the weekly sleep chart,
   * now also on this page) need every entry ever logged, not just a
   * recent slice. Fetched once when the stats page opens
   * (`fetchStatsData()`), not kept live/polled. */
  statsSleeps: Sleep[]
  statsFeeds: Feed[]
  statsDiaperChanges: DiaperChange[]
  statsTemperatures: Temperature[]
  /** Todas las temperaturas del bebé actual, para la tarjeta de las
   * últimas 48 h del Dashboard - aparte de `timeline` (que solo trae
   * las 50 entradas más recientes de todo y en un día ajetreado podría
   * dejar fuera alguna medición). Pocas filas por naturaleza. */
  temperatures: Temperature[]
  /** Pañales de los últimos `ALERTS_WINDOW_DAYS` días, para los avisos
   * del Dashboard ("lleva 3 días sin caca" necesita ir más atrás que
   * las 50 entradas de `timeline`). */
  recentDiaperChanges: RecentDiaperChange[]
  /** Registros creados sin conexión, pendientes de enviar
   * (lib/offlineQueue.ts). Persistidos en el propio móvil. */
  offlineQueue: QueuedLog[]
  /** Cambios sobre registros ya guardados (finalizar sin conexión). */
  offlineUpdates: QueuedUpdate[]
  flushingQueue: boolean
  /** Cuántos registros ha rechazado el servidor en el envío en segundo plano,
   * cuando ya nadie estaba esperando su respuesta (la vista lo avisa). */
  rejectedNotice: number
  /** true mientras lo que se ve viene de la foto guardada (lib/snapshot.ts)
   * y todavía no ha llegado la respuesta real del servidor. */
  hydratedFromSnapshot: boolean
  /** true desde que se cambia de bebé hasta que llegan sus datos: lo que se ve vacío
   * es que falta cargarlo, no que no haya nada (ver setCurrentBaby). */
  dataMissing: boolean
  /** ETag de la última línea temporal recibida (sondeo condicional). No
   * se guarda en la foto: con ella a la vista no vale. */
  timelineEtag: string | null
  /** ETag de la última respuesta del arranque (bootstrap condicional). Sí
   * se guarda en la foto: si al abrir no ha cambiado nada, el servidor
   * contesta 304 y la foto ya es lo último. */
  bootstrapEtag: string | null
  vaccinations: Vaccination[]
  vaccinationTemplate: VaccinationTemplateInfo | null
  checkups: Checkup[]
  vitaminDSchedule: VitaminDSchedule | null
  /** Last 14 days only, embedded in fetchVitaminDSchedule()'s response -
   * enough for the Dashboard's retroactive editor without a request per
   * day. Estadísticas needs the full history instead (see
   * vitaminDAllDoses/fetchAllVitaminDDoses()). */
  vitaminDRecentDoses: VitaminDDose[]
  vitaminDAllDoses: VitaminDDose[]
  /** De qué bebé es vitaminDAllDoses (null: sin cargar). Quien lo lea para
   * otra cosa que no sea Estadísticas debe comprobarlo: el array no se
   * vacía solo al cambiar de bebé. */
  vitaminDAllDosesFor: number | null
}

// Inserts (or, if one with the same type+id already exists, replaces
// and repositions) a single entry into an already-sorted-desc-by-`at`
// timeline array, returning a new array - used by create*/update* below
// to fold the POST/PUT response straight into `timeline` AND
// `dayTimeline` instead of a second round-trip re-fetching the whole
// thing just to learn what the first response already said. Applied to
// both arrays unconditionally, not just whichever one is currently
// rendered (see `rhythmTimeline` in DashboardView.vue) - real bug found
// live: editing/deleting an entry several days back only patched
// `timeline` (always "today"), so the visible list on that past day
// kept showing the stale version until navigating away and back forced
// a fresh `fetchDayTimeline()`. Harmless when the edited entry belongs
// to a different day than whatever `dayTimeline` currently holds - the
// view's own date-range filter (`visibleTimeline`) clips it back out
// before it would ever render, and the next real day-navigation
// overwrites `dayTimeline` wholesale from the server anyway. Correctly
// repositions on update too (editing a feed's `started_at` backwards,
// say), not just a same-slot overwrite - a plain `findIndex` +
// splice-in-place would leave it sorted wrong until the dashboard's own
// 5s poll caught up.
let dayTimelineRequestId = 0

function upsertTimelineEntry(timeline: TimelineEntry[], entry: TimelineEntry): TimelineEntry[] {
  const withoutExisting = timeline.filter(
    (existing) => !(existing.type === entry.type && existing.data.id === entry.data.id),
  )
  const insertAt = withoutExisting.findIndex(
    (existing) => new Date(existing.at).getTime() < new Date(entry.at).getTime(),
  )

  if (insertAt === -1) {
    return [...withoutExisting, entry]
  }

  return [...withoutExisting.slice(0, insertAt), entry, ...withoutExisting.slice(insertAt)]
}

// Same idea as upsertTimelineEntry above, generalized for the two flat
// (single-type) lists - growthMeasurements and milestones - each sorted
// desc by their own date field.
function upsertByDate<T extends { id: number }>(
  list: T[],
  item: T,
  dateOf: (item: T) => string,
): T[] {
  const withoutExisting = list.filter((existing) => existing.id !== item.id)
  const insertAt = withoutExisting.findIndex(
    (existing) => new Date(dateOf(existing)).getTime() < new Date(dateOf(item)).getTime(),
  )

  if (insertAt === -1) {
    return [...withoutExisting, item]
  }

  return [...withoutExisting.slice(0, insertAt), item, ...withoutExisting.slice(insertAt)]
}

// Mismo orden que devuelve el backend: por fecha prevista, las que no
// tienen fecha al final.
function sortVaccinations(list: Vaccination[]): Vaccination[] {
  return [...list].sort((a, b) => {
    if (a.due_date === b.due_date) return a.id - b.id
    if (a.due_date === null) return 1
    if (b.due_date === null) return -1
    return a.due_date.localeCompare(b.due_date)
  })
}

/** Lo del bebé actual que se guarda en la foto del Dashboard
 * (lib/snapshot.ts) para pintarlo al abrir sin esperar al servidor. */
export interface BabiesSnapshotData {
  timeline: TimelineEntry[]
  growthMeasurements: GrowthMeasurement[]
  milestones: Milestone[]
  sleepPrediction: SleepPrediction | null
  feedPrediction: FeedPrediction | null
  vitaminDSchedule: VitaminDSchedule | null
  vitaminDRecentDoses: VitaminDDose[]
  temperatures: Temperature[]
  recentDiaperChanges: RecentDiaperChange[]
  vaccinations: Vaccination[]
  vaccinationTemplate: VaccinationTemplateInfo | null
  checkups: Checkup[]
  /** Ausente en las fotos guardadas antes de poder apuntarlas sin conexión. */
  contractions?: Contraction[]
  /** Ausente en las fotos guardadas antes de existir el bootstrap condicional. */
  bootstrapEtag?: string | null
}

// Lo que ya se sabía la última vez que se usó la app, si hay una foto
// guardada de esta sesión (lib/snapshot.ts). Se aplica al crear el store;
// los datos reales llegan después y la sustituyen.
function hydratedState(): Partial<BabiesState> {
  const snapshot = loadSnapshot(getStoredToken())
  if (!snapshot) return {}

  const storedId = getStoredActiveBabyId()
  const current =
    snapshot.babies.find((baby) => baby.id === (storedId ?? snapshot.currentId)) ??
    snapshot.babies.find((baby) => baby.id === snapshot.currentId) ??
    snapshot.babies[0] ??
    null
  // La foto es del bebé que era el actual al guardarla: si ahora es otro,
  // no se mezcla su historial con el de este.
  if (current === null || current.id !== snapshot.currentId) {
    return { babies: snapshot.babies, current }
  }

  // Lo guardado en el móvil y aún sin enviar (la cola) manda sobre la foto: si
  // esta se hizo antes de ese registro, no se vería hasta que respondiera el
  // servidor (30 s o más con la API dormida) aunque lo acabes de registrar.
  const queue = loadQueue()
  const updates = loadUpdates()
  const data = snapshot.data

  return {
    ...data,
    timeline: withPendingUpdates(
      withPendingEntries(data.timeline, queue, current.id),
      updates,
      current.id,
    ),
    temperatures: withPendingChanges(data.temperatures, updates, current.id, 'temperature'),
    recentDiaperChanges: withPendingChanges(
      data.recentDiaperChanges,
      updates,
      current.id,
      'diaper_change',
    ),
    contractions: withPendingContractions(data.contractions ?? [], queue, updates, current.id),
    babies: snapshot.babies,
    current,
    hydratedFromSnapshot: true,
  }
}

export const useBabiesStore = defineStore('babies', {
  state: (): BabiesState => ({
    current: null,
    babies: [],
    timeline: [],
    dayTimeline: [],
    dayTimelineDate: null,
    growthMeasurements: [],
    growthReference: null,
    milestones: [],
    sleepPrediction: null,
    feedPrediction: null,
    contractions: [],
    statsSleeps: [],
    statsFeeds: [],
    statsDiaperChanges: [],
    statsTemperatures: [],
    temperatures: [],
    recentDiaperChanges: [],
    offlineQueue: loadQueue(),
    offlineUpdates: loadUpdates(),
    flushingQueue: false,
    rejectedNotice: 0,
    vaccinations: [],
    vaccinationTemplate: null,
    checkups: [],
    vitaminDSchedule: null,
    vitaminDRecentDoses: [],
    vitaminDAllDoses: [],
    vitaminDAllDosesFor: null,
    hydratedFromSnapshot: false,
    dataMissing: false,
    timelineEtag: null,
    bootstrapEtag: null,
    ...hydratedState(),
  }),

  actions: {
    /** Lo que se guarda en la foto del Dashboard (lib/snapshot.ts). */
    snapshotData(): BabiesSnapshotData {
      return {
        timeline: this.timeline,
        growthMeasurements: this.growthMeasurements,
        milestones: this.milestones,
        sleepPrediction: this.sleepPrediction,
        feedPrediction: this.feedPrediction,
        vitaminDSchedule: this.vitaminDSchedule,
        vitaminDRecentDoses: this.vitaminDRecentDoses,
        temperatures: this.temperatures,
        recentDiaperChanges: this.recentDiaperChanges,
        vaccinations: this.vaccinations,
        vaccinationTemplate: this.vaccinationTemplate,
        checkups: this.checkups,
        contractions: this.contractions,
        bootstrapEtag: this.bootstrapEtag,
      }
    },

    /** GET de algo del bebé actual (`path` cuelga de /babies/{id}). Devuelve null si no
     * hay bebé o si, mientras llegaba, se cambió a otro: los datos de uno no pueden
     * acabar bajo el nombre de otro. */
    async getForCurrentBaby(
      path: string,
      config?: AxiosRequestConfig,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ): Promise<{ babyId: number; data: any } | null> {
      if (!this.current) return null

      const babyId = this.current.id
      const url = `/babies/${babyId}/${path}`
      const { data } = await (config ? apiClient.get(url, config) : apiClient.get(url))
      return this.current?.id === babyId ? { babyId, data } : null
    },

    /** Loads every baby this caregiver has, and picks which one is
     * "current" - the previously-active one if it's still among them
     * (e.g. after a second baby was added elsewhere), otherwise the
     * first. */
    async fetchCurrent() {
      const { data } = await apiClient.get('/babies')
      this.babies = data.data

      const storedId = getStoredActiveBabyId()
      const previousId = this.current?.id ?? null
      const next = this.babies.find((baby) => baby.id === storedId) ?? this.babies[0] ?? null
      if (previousId !== null && previousId !== next?.id) {
        // El que se estaba viendo ya no es de esta cuenta (se borró o se salió de él
        // en otro móvil): sus datos no pasan al siguiente.
        this.setCurrentBaby(next)
      } else {
        this.current = next
        if (next) storeActiveBabyId(next.id)
      }
      this.reapplyPendingWrites()
    },

    /** Pone `baby` como actual y quita de la pantalla (y de la memoria) todo lo que
     * era del anterior. Nada de un bebé puede quedarse bajo el nombre de otro: si la
     * carga siguiente falla (sin conexión), se ve vacío y con aviso (`dataMissing`),
     * no el historial equivocado. Lo que siga en la cola para ese bebé sí se ve.
     * Quien llama carga después sus datos (fetchBootstrap). */
    setCurrentBaby(baby: Baby | null) {
      this.current = baby
      if (baby) storeActiveBabyId(baby.id)

      this.timeline = baby ? withPendingEntries([], this.offlineQueue, baby.id) : []
      this.dayTimeline = []
      this.dayTimelineDate = null
      this.growthMeasurements = []
      this.growthReference = null
      this.milestones = []
      this.sleepPrediction = null
      this.feedPrediction = null
      this.contractions = baby
        ? withPendingContractions([], this.offlineQueue, this.offlineUpdates, baby.id)
        : []
      this.statsSleeps = []
      this.statsFeeds = []
      this.statsDiaperChanges = []
      this.statsTemperatures = []
      this.temperatures = []
      this.recentDiaperChanges = []
      this.vaccinations = []
      this.vaccinationTemplate = null
      this.checkups = []
      this.vitaminDSchedule = null
      this.vitaminDRecentDoses = []
      this.vitaminDAllDoses = []
      this.vitaminDAllDosesFor = null
      // Sin huellas: un 304 ("no ha cambiado nada") dejaría la pantalla vacía.
      this.timelineEtag = null
      this.bootstrapEtag = null
      this.hydratedFromSnapshot = false
      this.dataMissing = baby !== null
    },

    /** Switches which already-loaded baby is shown - the caller (e.g.
     * DashboardView) still has to reload baby-scoped data (timeline,
     * predictions...) same as after create()/join(). */
    switchBaby(id: number) {
      const baby = this.babies.find((b) => b.id === id)
      if (baby && baby.id !== this.current?.id) this.setCurrentBaby(baby)
    },

    async create(payload: {
      name?: string
      due_date?: string
      birth_date?: string
      sex?: BabySex
    }) {
      const { data } = await apiClient.post('/babies', payload)
      this.babies.push(data.data)
      this.setCurrentBaby(data.data)
    },

    async join(inviteCode: string) {
      const { data } = await apiClient.post('/babies/join', { invite_code: inviteCode })
      if (!this.babies.some((baby) => baby.id === data.data.id)) {
        this.babies.push(data.data)
      }
      this.setCurrentBaby(data.data)
    },

    /** Aplica en pantalla una escritura pendiente (ver lib/pendingWrites.ts).
     * Es lo que hace "local primero" posible: el cambio se ve al instante y
     * también se vuelve a aplicar tras cada lectura del servidor
     * (reapplyPendingWrites) mientras no haya subido. */
    applyPendingWrite(write: Pick<PendingWrite, 'key' | 'method' | 'body'>) {
      const [kind, ...rest] = write.key.split(':')
      const body = (write.body ?? {}) as Record<string, unknown>
      const id = Number(rest[0])
      const isDelete = write.method === 'delete'

      if (kind === 'baby') {
        this.babies = this.babies.map((baby) => (baby.id === id ? { ...baby, ...body } : baby))
        if (this.current?.id === id) this.current = { ...this.current, ...body }
      } else if (kind === 'vitd-dose') {
        // Una escritura pendiente de otro bebé no se pinta en el actual.
        if (id !== this.current?.id) return
        const date = body.date as string
        const given = body.given as boolean
        const apply = (doses: VitaminDDose[]) => {
          const existing = doses.find((dose) => dose.date === date)
          const dose: VitaminDDose = existing
            ? { ...existing, given }
            : { id: -Number(date.replace(/-/g, '')), baby_id: id, date, given }
          return upsertByDate(doses, dose, (d) => d.date)
        }
        this.vitaminDRecentDoses = apply(this.vitaminDRecentDoses)
        if (this.vitaminDAllDosesFor === id) {
          this.vitaminDAllDoses = apply(this.vitaminDAllDoses)
        }
      } else if (kind === 'vitd-schedule') {
        if (id !== this.current?.id) return
        if (this.vitaminDSchedule) this.vitaminDSchedule = { ...this.vitaminDSchedule, ...body }
      } else if (kind === 'growth') {
        const existing = this.growthMeasurements.find((m) => m.id === id)
        if (isDelete) {
          this.growthMeasurements = this.growthMeasurements.filter((m) => m.id !== id)
        } else if (existing) {
          this.growthMeasurements = upsertByDate(
            this.growthMeasurements,
            { ...existing, ...body },
            (m) => m.measured_at,
          )
        }
      } else if (kind === 'vacc') {
        this.vaccinations = isDelete
          ? this.vaccinations.filter((v) => v.id !== id)
          : sortVaccinations(this.vaccinations.map((v) => (v.id === id ? { ...v, ...body } : v)))
      } else if (kind === 'checkup') {
        this.checkups = isDelete
          ? this.checkups.filter((c) => c.id !== id)
          : this.checkups
              .map((c) => (c.id === id ? { ...c, ...body } : c))
              .sort(
                (a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime(),
              )
      }
    },

    /** Tras traer datos del servidor: vuelve a poner encima lo que aún no ha
     * subido, para que una lectura no pise un cambio hecho sin conexión. */
    reapplyPendingWrites() {
      for (const write of usePendingWritesStore().items) this.applyPendingWrite(write)
    },

    /** Cambia algo que ya existe "local primero": lo aplica en pantalla, lo
     * deja en cola y lo envía por detrás (sin red queda pendiente y sube solo).
     * Si el servidor lo rechaza, lo deja como estaba y relanza el error. */
    async commitWrite(
      change: Pick<PendingWrite, 'key' | 'method' | 'url' | 'body'>,
    ): Promise<'saved' | 'queued'> {
      const before = {
        babies: this.babies,
        current: this.current,
        vitaminDRecentDoses: this.vitaminDRecentDoses,
        vitaminDAllDoses: this.vitaminDAllDoses,
        vitaminDAllDosesFor: this.vitaminDAllDosesFor,
        vitaminDSchedule: this.vitaminDSchedule,
        growthMeasurements: this.growthMeasurements,
        vaccinations: this.vaccinations,
        checkups: this.checkups,
      }
      this.applyPendingWrite(change)
      try {
        return await usePendingWritesStore().commit(change, apiClient)
      } catch (error) {
        if (this.current?.id === before.current?.id) {
          Object.assign(this, before)
        } else {
          // Ya se está viendo otro bebé: lo de antes no es suyo. Solo se corrige la lista.
          this.babies = this.babies.map(
            (baby) => before.babies.find((previous) => previous.id === baby.id) ?? baby,
          )
        }
        // Lo que siga pendiente de otros cambios no lo ha rechazado nadie.
        this.reapplyPendingWrites()
        throw error
      }
    },

    async updateBaby(payload: UpdateBabyPayload) {
      const baby = this.current!
      const result = await this.commitWrite({
        key: `baby:${baby.id}`,
        method: 'put',
        url: `/babies/${baby.id}`,
        body: payload,
      })
      // El servidor recalcula las fechas previstas de las vacunas pendientes al
      // cambiar la fecha de nacimiento: se recargan (si ya está guardado; si
      // sigue pendiente, el servidor aún no lo sabe).
      if (
        result === 'saved' &&
        payload.birth_date !== undefined &&
        payload.birth_date !== baby.birth_date &&
        this.current?.vaccinations_enabled
      ) {
        await this.fetchVaccinations()
      }
    },

    /** Unlinks the current user from the baby - the reverse of join(). The
     * backend rejects this as the last remaining caregiver (422), leaving
     * `current` untouched in that case. Falls back to another already-
     * loaded baby, if the caregiver still has one, instead of always
     * dropping to the onboarding screen. */
    async leave() {
      const leftId = this.current!.id
      await apiClient.delete(`/babies/${leftId}/leave`)

      this.babies = this.babies.filter((baby) => baby.id !== leftId)
      this.setCurrentBaby(this.babies[0] ?? null)
    },

    /** Permanently deletes the current baby and all its data - the
     * backend only allows this for the last remaining caregiver (422
     * otherwise), since deleting a baby someone else still cares for
     * would destroy their data without their consent - `leave()` is the
     * right action to share custody. Falls back to another already-
     * loaded baby, same as leave(), since a caregiver can have more than
     * one. */
    async remove() {
      const removedId = this.current!.id
      await apiClient.delete(`/babies/${removedId}`)

      this.babies = this.babies.filter((baby) => baby.id !== removedId)
      this.setCurrentBaby(this.babies[0] ?? null)
    },

    async regenerateInviteCode() {
      if (!this.current) {
        return
      }

      const { data } = await apiClient.post(`/babies/${this.current.id}/invite-code`)
      this.applySavedBaby(data.data)
    },

    /** El bebé tal como lo devuelve el servidor, con lo que aún no haya subido encima. */
    applySavedBaby(saved: Baby) {
      this.babies = this.babies.map((baby) => (baby.id === saved.id ? saved : baby))
      if (this.current?.id === saved.id) this.current = saved
      this.reapplyPendingWrites()
    },

    async fetchTimeline(force = false) {
      if (!this.current) {
        return
      }

      // Una sola petición a la vez por bebé: con la API dormida (Render tarda
      // ~30 s en despertar), el sondeo, la vuelta a la app y la reconexión
      // apilaban hasta tres peticiones iguales esperando al mismo servidor. La
      // que llega después se une a la que ya está en curso, salvo que pida la
      // lista completa (`force`) y la de curso sea condicional.
      const babyId = this.current.id
      const running = timelineRequests.get(this)
      if (running && running.babyId === babyId && (running.force || !force)) {
        return running.promise
      }

      const promise = this.requestTimeline(babyId, force).finally(() => {
        if (timelineRequests.get(this)?.promise === promise) timelineRequests.delete(this)
      })
      timelineRequests.set(this, { babyId, force, promise })
      return promise
    },

    async requestTimeline(babyId: number, force: boolean) {
      // Sondeo condicional: con la huella (ETag) de la última respuesta, el
      // servidor contesta 304 sin cuerpo si nada ha cambiado - casi siempre
      // - y no hay que volver a pintar la lista. `force` pide la completa
      // (red de seguridad contra una huella que no detecte un cambio).
      const epoch = queueDrainEpoch
      const headers =
        this.timelineEtag && !force ? { 'If-None-Match': this.timelineEtag } : undefined
      const response = await apiClient.get(`/babies/${babyId}/timeline`, {
        headers,
        validateStatus: (status) => (status >= 200 && status < 300) || status === 304,
      })
      if (response.status === 304) return
      // Si se cambió de bebé mientras tanto, la respuesta ya no vale.
      if (this.current?.id !== babyId) return

      this.timelineEtag = response.headers?.etag ?? null
      this.applyTimeline(response.data.data, babyId)
      if (epoch !== queueDrainEpoch) this.refetchAfterQueueDrained()
    },

    /** Vuelve a pedir la lista completa tras un envío que coincidió con otra petición. */
    refetchAfterQueueDrained() {
      void this.fetchTimeline(true).catch(() => {})
    },

    // Lo que sigue en la cola sin conexión no viene del servidor:
    // se vuelve a añadir para que no desaparezca en cada sondeo.
    applyTimeline(entries: TimelineEntry[], babyId: number) {
      this.timeline = withPendingUpdates(
        withPendingEntries(entries, this.offlineQueue, babyId),
        this.offlineUpdates,
        babyId,
      )
    },

    /** La petición del arranque, sin aplicar nada. Condicional: con el ETag de
     * la última respuesta (también el de la foto guardada), el servidor
     * contesta 304 si no ha cambiado nada y no se envía ni se recalcula
     * todo. */
    async requestBootstrap(babyId: number): Promise<BootstrapResult> {
      const since = new Date(Date.now() - ALERTS_WINDOW_DAYS * 86_400_000).toISOString()
      const response = await apiClient.get(`/babies/${babyId}/bootstrap`, {
        params: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone, since },
        headers: this.bootstrapEtag ? { 'If-None-Match': this.bootstrapEtag } : undefined,
        validateStatus: (status) => (status >= 200 && status < 300) || status === 304,
      })

      if (response.status === 304) return { status: 'unchanged' }

      return { status: 'fresh', body: response.data, etag: response.headers?.etag ?? null }
    },

    /** Arranque en paralelo: lanza la petición del Dashboard AHORA, con el
     * bebé que ya se conoce (el de la foto guardada, o el último activo), sin
     * esperar a que `/babies` diga cuál es el actual. El resultado se recoge
     * después con fetchBootstrap(early) y solo se usa si el bebé coincide.
     * No se hace con registros pendientes sin conexión: esos se envían antes
     * (flushOfflineQueue) y la respuesta ya tendría que incluirlos. */
    startEarlyBootstrap(): EarlyBootstrap | null {
      if (this.offlineQueue.length > 0 || this.offlineUpdates.length > 0) return null

      const babyId = this.current?.id ?? getStoredActiveBabyId()
      if (babyId === null) return null

      return {
        babyId,
        // Sin rechazos sin atender: un fallo se recoge en fetchBootstrap.
        result: this.requestBootstrap(babyId).then(
          (value) => ({ ok: true as const, value }),
          () => ({ ok: false as const }),
        ),
      }
    },

    /** Todo lo que el Dashboard pide al abrir un bebé, en UNA petición
     * (GET /babies/{id}/bootstrap) en vez de 8-10 en paralelo: en
     * producción cada una pagaba su propia conexión a la base de datos y
     * tardaba 1,6-3 s. Si el backend todavía no tiene el endpoint (404,
     * p.ej. el frontend se despliega antes), se piden por separado. */
    async fetchBootstrap(early: EarlyBootstrap | null = null) {
      if (!this.current) {
        return
      }

      const babyId = this.current.id
      const epoch = queueDrainEpoch
      let result: BootstrapResult | null = null

      // El arranque en paralelo (startEarlyBootstrap) ya lo pidió: se espera
      // a esa respuesta. Si falló, o era para otro bebé, se pide de nuevo.
      if (early !== null && early.babyId === babyId) {
        const earlyResult = await early.result
        if (earlyResult.ok) result = earlyResult.value
      }

      if (result === null) {
        try {
          result = await this.requestBootstrap(babyId)
        } catch (error) {
          if ((error as { response?: { status?: number } }).response?.status !== 404) throw error
          await this.fetchBootstrapSeparately()
          return
        }
      }

      // Cambió de bebé mientras tanto: esa respuesta ya no vale.
      if (this.current?.id !== babyId) return

      if (this.vitaminDAllDosesFor !== babyId) {
        this.vitaminDAllDoses = []
        this.vitaminDAllDosesFor = null
      }

      // 304: no ha cambiado nada desde la última vez (la foto guardada, o lo
      // ya cargado, sigue siendo lo último): no hay nada que aplicar.
      if (result.status === 'unchanged') {
        this.hydratedFromSnapshot = false
        this.dataMissing = false
        return
      }

      const body = result.body
      this.bootstrapEtag = result.etag
      this.applyTimeline(body.timeline.data, babyId)
      this.timelineEtag = body.timeline_etag ?? null
      this.growthMeasurements = body.growth_measurements.data
      this.milestones = body.milestones.data
      this.sleepPrediction = body.sleep_prediction.data
      this.feedPrediction = body.feed_prediction.data
      this.vitaminDSchedule = body.vitamin_d_schedule.data
      this.vitaminDRecentDoses = body.vitamin_d_schedule.recent_doses
      this.temperatures = withPendingChanges(
        body.temperatures.data,
        this.offlineUpdates,
        babyId,
        'temperature',
      )
      this.recentDiaperChanges = withPendingChanges(
        body.recent_diaper_changes.data,
        this.offlineUpdates,
        babyId,
        'diaper_change',
      )
      if (body.vaccinations && body.checkups) {
        this.vaccinations = body.vaccinations.data
        this.vaccinationTemplate = body.vaccinations.template
        this.checkups = body.checkups.data
      } else {
        this.vaccinations = []
        this.checkups = []
      }
      this.reapplyPendingWrites()
      this.hydratedFromSnapshot = false
      this.dataMissing = false
      if (epoch !== queueDrainEpoch) this.refetchAfterQueueDrained()
    },

    /** Respaldo de fetchBootstrap(): las mismas peticiones, una a una. */
    async fetchBootstrapSeparately() {
      await Promise.all([
        this.fetchTimeline(),
        this.fetchGrowthMeasurements(),
        this.fetchMilestones(),
        this.fetchSleepPrediction(),
        this.fetchFeedPrediction(),
        this.fetchVitaminDSchedule(),
        this.fetchTemperatures(),
        this.fetchRecentDiaperChanges(),
        this.current?.vaccinations_enabled
          ? this.fetchVaccinations()
          : Promise.resolve().then(() => {
              this.vaccinations = []
              this.checkups = []
            }),
      ])
      this.hydratedFromSnapshot = false
      this.dataMissing = false
    },

    /** Pinta un día pasado con lo que ya hay en el móvil, si la línea temporal llega
     * más atrás de ese día (está entero en ella). Así ayer o anteayer salen al
     * instante y también sin conexión. Devuelve false si no lo cubre. */
    showDayFromTimeline(date: string): boolean {
      const oldest = this.timeline[this.timeline.length - 1]
      if (!oldest || new Date(oldest.at) >= parseDateOnly(date)) return false
      this.dayTimeline = this.timeline
      return true
    },

    // `date` is a plain "YYYY-MM-DD" - the backend returns every entry
    // that could overlap that calendar day (see TimelineController),
    // not the usual "most recent N overall".
    async fetchDayTimeline(date: string) {
      if (!this.current) {
        return
      }

      // Solo cuenta la última petición: con el selector de fecha se puede saltar de un
      // día a otro antes de que llegue la primera respuesta, y la lenta no debe pisar a la
      // buena. Tampoco si mientras tanto se cambió de bebé.
      const requestId = ++dayTimelineRequestId
      const babyId = this.current.id
      this.dayTimelineDate = date
      const { data } = await apiClient.get(`/babies/${babyId}/timeline`, {
        params: { date, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      })
      if (requestId !== dayTimelineRequestId || this.current?.id !== babyId) {
        return
      }
      // Lo aún sin enviar también se ve al repasar un día (la vista lo recorta a ese día).
      this.dayTimeline = withPendingUpdates(
        withPendingEntries(data.data, this.offlineQueue, babyId),
        this.offlineUpdates,
        babyId,
      )
    },

    // The POST/PUT response is already the full created/updated record -
    // the second round-trip a plain fetchTimeline() would add exists only
    // to learn what that response just said, and was reported live as
    // making creating something feel as slow as the old (pre-optimistic)
    // delete did. Folded straight into `timeline` via upsertTimelineEntry
    // instead.
    // --- Registro sin conexión (lib/offlineQueue.ts) ---

    /** Crea un registro: se guarda PRIMERO en el móvil (la cola) y se ve al
     * instante como pendiente; el envío va por detrás. Devuelve 'saved' si el
     * servidor lo confirmó en el margen SYNC_GRACE_MS, o 'queued' (la vista
     * avisa de que queda pendiente de enviar) si no ha contestado todavía. Un
     * error con respuesta del servidor (validación...) se relanza, como siempre. */
    async createLog(
      type: QueuedLogType,
      payload: Record<string, unknown>,
    ): Promise<'saved' | 'queued'> {
      return this.enqueueLog({
        clientUuid: newClientUuid(),
        tempId: nextTempId(),
        babyId: this.current!.id,
        type,
        payload,
        queuedAt: new Date().toISOString(),
      })
    },

    async enqueueLog(log: QueuedLog): Promise<'saved' | 'queued'> {
      this.offlineQueue = [...this.offlineQueue, log]
      saveQueue(this.offlineQueue)
      this.showPendingLog(log)
      return this.awaitQueued(log.clientUuid)
    },

    awaitQueued(clientUuid: string): Promise<'saved' | 'queued'> {
      return this.awaitVerdict(`create:${clientUuid}`, () =>
        this.offlineQueue.some((log) => log.clientUuid === clientUuid),
      )
    },

    /** "Deshacer" un borrado: se crea otra vez con los mismos datos. Siempre como un
     * registro nuevo, sin intentar anular el borrado: puede que ya esté viajando al
     * servidor, y entonces el registro volvería a desaparecer solo. */
    async restoreLog(entry: TimelineEntry): Promise<'saved' | 'queued'> {
      return this.createLog(entry.type, payloadOf(entry))
    },

    /** Pinta un registro de la cola. También en el día que se esté repasando: la vista
     * recorta la lista a ese día, así que uno de otra fecha no estorba. */
    showPendingLog(log: QueuedLog) {
      if (log.type === 'contraction') {
        this.reapplyPendingContractions()
        return
      }
      // Ni su versión pendiente anterior ni, si ya se envió, la que devolvió el servidor.
      const others = (e: TimelineEntry) =>
        e.pending !== log.clientUuid &&
        (e.data as { client_uuid?: string | null }).client_uuid !== log.clientUuid
      this.timeline = upsertTimelineEntry(this.timeline.filter(others), pendingEntry(log))
      this.dayTimeline = upsertTimelineEntry(this.dayTimeline.filter(others), pendingEntry(log))
    },

    /** Las contracciones en pantalla, con lo que haya ahora mismo en la cola. */
    reapplyPendingContractions() {
      if (!this.current) return
      this.contractions = withPendingContractions(
        this.contractions,
        this.offlineQueue,
        this.offlineUpdates,
        this.current.id,
      )
    },

    /** Arranca el envío (o se une al que ya corre) y espera como mucho
     * SYNC_GRACE_MS a que el servidor dé su veredicto sobre `key`. Si lo
     * rechazó, lanza su error; si ya no está en la cola, 'saved'; si sigue
     * en ella (red muerta o API lenta), 'queued' y el envío continúa solo. */
    async awaitVerdict(key: string, isStillQueued: () => boolean): Promise<'saved' | 'queued'> {
      const state = flushStateOf(this)
      state.awaitingVerdict.add(key)
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        void this.flushOfflineQueue()
        const running = state.inFlight
        if (running) {
          await Promise.race([
            running,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, SYNC_GRACE_MS)
            }),
          ])
        }
        if (state.verdictErrors.has(key)) {
          const error = state.verdictErrors.get(key)
          state.verdictErrors.delete(key)
          throw error
        }
        return isStillQueued() ? 'queued' : 'saved'
      } finally {
        clearTimeout(timer)
        state.awaitingVerdict.delete(key)
        state.verdictErrors.delete(key)
      }
    },

    /** Pone en pantalla un registro tal como lo ha guardado el servidor: línea temporal
     * y, para pañales, temperaturas y contracciones, su lista aparte. Si mientras se
     * enviaba se volvió a cambiar o se borró, manda eso, que aún está en la cola. */
    applySavedLog(type: QueuedLogType, data: TimelineEntry['data'] | Contraction) {
      const babyId = this.current!.id
      const updates = this.offlineUpdates
      if (type === 'contraction') {
        this.contractions = upsertByDate(
          this.contractions,
          data as Contraction,
          (c) => c.started_at,
        )
        this.reapplyPendingContractions()
        return
      }

      const at =
        type === 'diaper_change'
          ? (data as DiaperChange).changed_at
          : type === 'temperature'
            ? (data as Temperature).measured_at
            : (data as Feed | Sleep).started_at
      const entry = { type, at, data } as TimelineEntry
      const apply = (list: TimelineEntry[]) =>
        withPendingUpdates(upsertTimelineEntry(list, entry), updates, babyId)
      this.timeline = apply(this.timeline)
      this.dayTimeline = apply(this.dayTimeline)
      if (type === 'diaper_change') {
        this.recentDiaperChanges = withPendingChanges(
          upsertByDate(this.recentDiaperChanges, data as DiaperChange, (c) => c.changed_at),
          updates,
          babyId,
          type,
        )
      }
      if (type === 'temperature') {
        this.temperatures = withPendingChanges(
          upsertByDate(this.temperatures, data as Temperature, (t) => t.measured_at),
          updates,
          babyId,
          type,
        )
      }
    },

    /** El servidor ha rechazado un cambio que ya se veía hecho: se vuelve a leer lo
     * guardado. Sin huella, porque allí no ha cambiado nada y un 304 dejaría en
     * pantalla lo que acaba de rechazar. */
    reloadAfterRejection(type: QueuedLogType) {
      const ignore = () => {}
      if (type === 'contraction') {
        void this.fetchContractions().catch(ignore)
        return
      }
      this.timelineEtag = null
      this.bootstrapEtag = null
      void this.fetchBootstrap().catch(ignore)
      if (this.dayTimelineDate) void this.fetchDayTimeline(this.dayTimelineDate).catch(ignore)
    },

    /** Envía la cola en orden. Para en el primer fallo de red (se
     * reintenta en el siguiente sondeo o al volver la conexión); un
     * registro rechazado por el servidor (p.ej. validación) se descarta
     * y cuenta en `rejected`, para que la vista lo avise. */
    async flushOfflineQueue(): Promise<{ sent: number; rejected: number }> {
      const state = flushStateOf(this)
      // Ya hay un envío en curso: él mismo recoge lo que entre (ver runFlush).
      if (state.inFlight) return { sent: 0, rejected: 0 }
      if (this.offlineQueue.length === 0 && this.offlineUpdates.length === 0)
        return { sent: 0, rejected: 0 }

      this.flushingQueue = true
      state.inFlight = this.runFlush().finally(() => {
        state.inFlight = null
        state.controller = null
        this.flushingQueue = false
      })
      return state.inFlight
    },

    /** Un ciclo de envío: la cola de altas y después los cambios sobre
     * registros ya guardados, repetido mientras entren registros nuevos (se
     * guardan sin esperar a que acabe el envío anterior). Para en el primer
     * fallo de red. */
    async runFlush(): Promise<{ sent: number; rejected: number }> {
      let sent = 0
      let rejected = 0

      // El servidor dijo que no: si alguien espera ese veredicto (un guardado
      // recién hecho) se lo damos a él; si no, se avisa a la vista aparte.
      const state = flushStateOf(this)
      const reject = (key: string, error: unknown) => {
        rejected++
        if (state.awaitingVerdict.has(key)) state.verdictErrors.set(key, error)
        else this.rejectedNotice++
      }

      // Todas las peticiones de este ciclo comparten una señal para poder
      // cortarlas de golpe (abortStuckFlush) si la conexión se recupera
      // mientras alguna sigue colgada en la antigua.
      const controller = new AbortController()
      state.controller = controller
      state.startedAt = Date.now()
      const request = { timeout: FLUSH_REQUEST_TIMEOUT_MS, signal: controller.signal }
      // Cortar una petición no es un rechazo del servidor: el registro sigue en
      // la cola y se reenvía (es seguro, ver FLUSH_REQUEST_TIMEOUT_MS).
      const isUnreachable = isRetryableError

      let offline = false
      for (let pass = 0; pass < MAX_FLUSH_PASSES && !offline; pass++) {
        const logs = [...this.offlineQueue]
        const updates = [...this.offlineUpdates]
        if (logs.length === 0 && updates.length === 0) break

        for (const { clientUuid } of logs) {
          // Se relee la cola: mientras se enviaban los anteriores este se pudo borrar
          // (ya no está) o editar.
          const log = this.markAttempted(clientUuid)
          if (!log) continue
          const sentPayload = JSON.stringify(log.payload)
          try {
            const { data } = await apiClient.post(
              endpointFor(log),
              { ...log.payload, client_uuid: log.clientUuid },
              request,
            )
            if (this.isDiscarded(log.clientUuid)) {
              // Borrado mientras viajaba (o tras un intento sin respuesta): ya se sabe
              // su id, así que se borra del servidor en la siguiente vuelta.
              this.queueDelete(log.type, data.data.id, log.babyId)
              this.removeQueued(log.clientUuid)
              continue
            }
            this.carryOverEditsMadeWhileSending(log, sentPayload, data.data?.id)
            this.removeQueued(log.clientUuid)
            if (this.current?.id === log.babyId) this.applySavedLog(log.type, data.data)
            sent++
          } catch (error) {
            if (isUnreachable(error)) {
              offline = true
              break
            }
            const discarded = this.isDiscarded(log.clientUuid)
            this.removeQueued(log.clientUuid)
            // Rechazado y además ya borrado: no hay nada que avisar.
            if (discarded) continue
            reject(`create:${log.clientUuid}`, error)
          }
        }
        if (offline) break

        // Después de las altas, los cambios sobre registros ya guardados.
        for (const update of updates) {
          // Ya no está en la cola: otro cambio lo sustituyó, o se cerró la sesión.
          if (!this.offlineUpdates.some((u) => isSameUpdate(u, update))) continue
          const key = `${update.action === 'delete' ? 'delete' : 'update'}:${update.type}:${update.targetId}`
          try {
            if (update.action === 'delete') {
              await apiClient.delete(updateEndpoint(update), request)
              this.removeQueuedUpdate(update)
            } else {
              const { data } = await apiClient.put(updateEndpoint(update), update.payload, request)
              this.removeQueuedUpdate(update)
              if (this.current?.id === update.babyId) this.applySavedLog(update.type, data.data)
            }
            sent++
          } catch (error) {
            if (isUnreachable(error)) {
              offline = true
              break
            }
            this.removeQueuedUpdate(update)
            // Borrar algo que ya no existe (404) es el resultado buscado.
            if (
              update.action === 'delete' &&
              (error as { response?: { status?: number } }).response?.status === 404
            ) {
              sent++
            } else {
              reject(key, error)
              if (this.current?.id === update.babyId) this.reloadAfterRejection(update.type)
            }
          }
        }
      }

      return { sent, rejected }
    },

    /** Si mientras se enviaba un alta se le hizo un cambio (p. ej. "Finalizar"
     * un sueño que aún estaba en la cola), el servidor la recibió SIN ese cambio
     * y quitar el alta de la cola lo perdería: se convierte en un cambio
     * pendiente sobre el registro ya creado (se envía en la siguiente vuelta).
     * Igual si se cambió tras un intento sin respuesta: puede que el servidor ya
     * tuviera el alta original, y entonces el reenvío no la actualiza. */
    carryOverEditsMadeWhileSending(log: QueuedLog, sentPayload: string, newId: unknown) {
      if (typeof newId !== 'number') return

      const latest = this.offlineQueue.find((l) => l.clientUuid === log.clientUuid)
      if (!latest) return
      if (!latest.editedAfterAttempt && JSON.stringify(latest.payload) === sentPayload) return

      const update: QueuedUpdate = {
        babyId: log.babyId,
        type: log.type,
        targetId: newId,
        payload: { ...latest.payload },
        queuedAt: new Date().toISOString(),
      }
      this.offlineUpdates = [
        ...this.offlineUpdates.filter((u) => !(u.type === update.type && u.targetId === newId)),
        update,
      ]
      saveUpdates(this.offlineUpdates)
    },

    /** Sin red al borrar algo ya guardado: el borrado queda en cola (la
     * entrada ya se quitó de la vista) y sustituye cualquier cambio
     * pendiente de ese registro. */
    queueDelete(type: QueuedLogType, targetId: number, babyId?: number) {
      const update: QueuedUpdate = {
        babyId: babyId ?? this.current!.id,
        type,
        targetId,
        action: 'delete',
        payload: {},
        queuedAt: new Date().toISOString(),
      }
      this.offlineUpdates = [
        ...this.offlineUpdates.filter((u) => !(u.type === type && u.targetId === targetId)),
        update,
      ]
      saveUpdates(this.offlineUpdates)
    },

    /** Quita de la cola SOLO ese cambio ya enviado: si mientras tanto se
     * guardó otro más reciente sobre el mismo registro (distinto `queuedAt`),
     * se conserva para enviarlo después. */
    removeQueuedUpdate(update: QueuedUpdate) {
      queueDrainEpoch++
      this.offlineUpdates = this.offlineUpdates.filter((u) => !isSameUpdate(u, update))
      saveUpdates(this.offlineUpdates)
    },

    /** Corta las peticiones del envío en curso. Cuando la conexión se recupera
     * (otra wifi, volver la cobertura) las que seguían colgadas en la antigua
     * no se enteran y esperarían su tiempo de espera entero (20 s) antes de
     * reintentarse. Lo pendiente sigue en la cola: el siguiente envío lo manda.
     * Con `minAgeMs` solo corta si el envío lleva al menos ese tiempo en marcha
     * (uno recién lanzado puede ser solo lento, no colgado). */
    abortStuckFlush(minAgeMs = 0) {
      const state = flushStateOf(this)
      if (Date.now() - state.startedAt >= minAgeMs) state.controller?.abort()
    },

    /** Espera a que acabe el envío en curso, si lo hay (tras cortarlo, cuando
     * termina de recoger los restos), para empezar el siguiente sin que lo
     * confunda con uno vivo. */
    async whenFlushIdle(): Promise<void> {
      await flushStateOf(this).inFlight?.catch(() => {})
    },

    /** Guarda un cambio sobre un registro ya existente; si no hay red y
     * `queueIfOffline`, lo deja en cola (y ya visible en la línea
     * temporal) en vez de fallar. Un error con respuesta se relanza. */
    async updateOrQueue(
      type: QueuedLogType,
      targetId: number,
      payload: Record<string, unknown>,
    ): Promise<'saved' | 'queued'> {
      if (targetId < 0) return this.updateUnsent(type, targetId, payload)

      const update: QueuedUpdate = {
        babyId: this.current!.id,
        type,
        targetId,
        payload,
        queuedAt: new Date().toISOString(),
      }

      // Local primero, igual que las altas y los borrados: el cambio se ve al
      // instante (la entrada ya sale editada) y se envía por detrás. Antes las
      // ediciones desde un formulario esperaban a la red hasta 7 s y, sin
      // conexión, fallaban con "hace falta conexión".
      this.offlineUpdates = [
        ...this.offlineUpdates.filter((u) => !(u.type === type && u.targetId === targetId)),
        update,
      ]
      saveUpdates(this.offlineUpdates)
      this.timeline = withPendingUpdates(this.timeline, [update], update.babyId)
      this.dayTimeline = withPendingUpdates(this.dayTimeline, [update], update.babyId)
      if (type === 'diaper_change') {
        this.recentDiaperChanges = withPendingChanges(
          this.recentDiaperChanges,
          [update],
          update.babyId,
          type,
        )
      }
      if (type === 'temperature') {
        this.temperatures = withPendingChanges(this.temperatures, [update], update.babyId, type)
      }
      if (type === 'contraction') this.reapplyPendingContractions()

      return this.awaitVerdict(`update:${type}:${targetId}`, () =>
        this.offlineUpdates.some(
          (u) =>
            u.type === type &&
            u.targetId === targetId &&
            u.action !== 'delete' &&
            u.queuedAt === update.queuedAt,
        ),
      )
    },

    /** Cambio sobre un registro que se abrió cuando aún no se había enviado (id
     * provisional). Si sigue en la cola, sale ya con el cambio. Si salió de ella con el
     * formulario abierto (se envió, lo envió otra pestaña o lo rechazó el servidor), se
     * vuelve a encolar con su mismo `client_uuid`: el servidor no lo duplica, devuelve
     * el que tenga y el cambio se le manda aparte (`carryOverEditsMadeWhileSending`). */
    async updateUnsent(
      type: QueuedLogType,
      tempId: number,
      payload: Record<string, unknown>,
    ): Promise<'saved' | 'queued'> {
      const queued = this.offlineQueue.find((log) => log.tempId === tempId)
      if (queued) {
        this.updateQueued(tempId, payload)
        return this.awaitQueued(queued.clientUuid)
      }
      return this.enqueueLog({
        clientUuid: leftTheQueue.get(tempId) ?? newClientUuid(),
        tempId,
        babyId: this.current!.id,
        type,
        payload,
        queuedAt: new Date().toISOString(),
        attempted: true,
        editedAfterAttempt: true,
      })
    },

    /** Borra un registro que todavía está en la cola. Si nunca se intentó enviar basta
     * con quitarlo. Si se intentó, el servidor puede tenerlo ya (o estar guardándolo
     * ahora mismo): se oculta y se deja marcado para que el envío lo borre también
     * allí; si no, reaparecía en cuanto llegaba la respuesta. */
    deleteQueued(clientUuid: string) {
      const log = this.offlineQueue.find((l) => l.clientUuid === clientUuid)
      if (!log?.attempted) {
        this.removeQueued(clientUuid)
        return
      }

      this.offlineQueue = this.offlineQueue.map((l) =>
        l.clientUuid === clientUuid ? { ...l, discarded: true } : l,
      )
      saveQueue(this.offlineQueue)
      this.hidePendingEntry(clientUuid)
      void this.flushOfflineQueue()
    },

    /** Deja constancia, antes de enviarlo, de que el servidor puede llegar a tenerlo.
     * Devuelve el registro tal como está ahora en la cola, o undefined si ya no está. */
    markAttempted(clientUuid: string): QueuedLog | undefined {
      const log = this.offlineQueue.find((l) => l.clientUuid === clientUuid)
      if (!log || log.attempted) return log

      const marked: QueuedLog = { ...log, attempted: true }
      this.offlineQueue = this.offlineQueue.map((l) => (l.clientUuid === clientUuid ? marked : l))
      saveQueue(this.offlineQueue)
      return marked
    },

    isDiscarded(clientUuid: string): boolean {
      return this.offlineQueue.some((l) => l.clientUuid === clientUuid && l.discarded === true)
    },

    hidePendingEntry(clientUuid: string) {
      const keep = (entry: TimelineEntry) => entry.pending !== clientUuid
      this.timeline = this.timeline.filter(keep)
      this.dayTimeline = this.dayTimeline.filter(keep)
      this.reapplyPendingContractions()
    },

    /** Otra pestaña ha cambiado la cola guardada en el móvil: se lee de nuevo, o la
     * siguiente escritura de esta borraría lo que apuntó la otra. */
    reloadQueues() {
      for (const log of this.offlineQueue) leftTheQueue.set(log.tempId, log.clientUuid)
      this.offlineQueue = loadQueue()
      this.offlineUpdates = loadUpdates()
      if (!this.current) return
      const queued = new Set(this.offlineQueue.map((log) => log.clientUuid))
      const keep = (entry: TimelineEntry) => !entry.pending || queued.has(entry.pending)
      this.applyTimeline(this.timeline.filter(keep), this.current.id)
      this.reapplyPendingContractions()
    },

    removeQueued(clientUuid: string) {
      queueDrainEpoch++
      const log = this.offlineQueue.find((l) => l.clientUuid === clientUuid)
      if (log) leftTheQueue.set(log.tempId, clientUuid)
      this.offlineQueue = this.offlineQueue.filter((log) => log.clientUuid !== clientUuid)
      saveQueue(this.offlineQueue)
      this.hidePendingEntry(clientUuid)
    },

    /** Cambia un registro todavía en cola (p.ej. "Finalizar" un sueño
     * creado sin conexión) - se envía ya con el cambio. */
    updateQueued(tempId: number, patch: Record<string, unknown>) {
      const log = this.offlineQueue.find((l) => l.tempId === tempId)
      if (!log) return
      const updated: QueuedLog = {
        ...log,
        payload: { ...log.payload, ...patch },
        ...(log.attempted ? { editedAfterAttempt: true } : {}),
      }
      this.offlineQueue = this.offlineQueue.map((l) => (l.tempId === tempId ? updated : l))
      saveQueue(this.offlineQueue)
      this.showPendingLog(updated)
    },

    async createFeed(payload: CreateFeedPayload) {
      return this.createLog('feed', { ...payload })
    },

    async updateFeed(id: number, payload: CreateFeedPayload) {
      return this.updateOrQueue('feed', id, { ...payload })
    },

    async createSleep(payload: CreateSleepPayload) {
      return this.createLog('sleep', { ...payload })
    },

    async updateSleep(id: number, payload: CreateSleepPayload) {
      return this.updateOrQueue('sleep', id, { ...payload })
    },

    async createDiaperChange(payload: CreateDiaperChangePayload) {
      return this.createLog('diaper_change', { ...payload })
    },

    async updateDiaperChange(id: number, payload: CreateDiaperChangePayload) {
      return this.updateOrQueue('diaper_change', id, { ...payload })
    },

    async fetchRecentDiaperChanges() {
      const since = new Date(Date.now() - ALERTS_WINDOW_DAYS * 86_400_000).toISOString()
      const response = await this.getForCurrentBaby('diaper-changes', {
        params: { since, compact: 1 },
      })
      if (!response) return
      this.recentDiaperChanges = withPendingChanges(
        response.data.data,
        this.offlineUpdates,
        response.babyId,
        'diaper_change',
      )
    },

    // --- Vacunas y revisiones ---

    async fetchVaccinations() {
      if (!this.current) {
        return
      }

      const babyId = this.current.id
      const [vaccinations, checkups] = await Promise.all([
        apiClient.get(`/babies/${babyId}/vaccinations`),
        apiClient.get(`/babies/${babyId}/checkups`),
      ])
      if (this.current?.id !== babyId) return
      this.vaccinations = vaccinations.data.data
      this.vaccinationTemplate = vaccinations.data.template
      this.checkups = checkups.data.data
      this.reapplyPendingWrites()
    },

    /** Activa/desactiva y elige la comunidad; el backend genera (o
     * rehace) la lista desde la plantilla y devuelve el bebé y la lista. */
    async updateVaccinationSettings(payload: {
      vaccinations_enabled: boolean
      region: Region | null
    }) {
      const { data } = await apiClient.put(
        `/babies/${this.current!.id}/vaccinations/settings`,
        payload,
      )
      this.applySavedBaby(data.baby)
      if (this.current?.id !== data.baby.id) return
      this.vaccinations = data.data
      this.vaccinationTemplate = data.template
    },

    async saveVaccination(id: number | null, payload: SaveVaccinationPayload) {
      const babyId = this.current!.id
      // Editar una que ya existe es "local primero"; crear una nueva sigue
      // necesitando conexión (no hay forma de evitar duplicarla al reenviar).
      if (id) {
        await this.commitWrite({
          key: `vacc:${id}`,
          method: 'put',
          url: `/babies/${babyId}/vaccinations/${id}`,
          body: payload,
        })
        return
      }
      const { data } = await apiClient.post(`/babies/${babyId}/vaccinations`, payload)
      if (this.current?.id !== babyId) return
      const saved: Vaccination = data.data
      const others = this.vaccinations.filter((v) => v.id !== saved.id)
      this.vaccinations = sortVaccinations([...others, saved])
    },

    async deleteVaccination(id: number) {
      await this.commitWrite({
        key: `vacc:${id}`,
        method: 'delete',
        url: `/babies/${this.current!.id}/vaccinations/${id}`,
      })
    },

    async saveCheckup(id: number | null, payload: SaveCheckupPayload) {
      const babyId = this.current!.id
      if (id) {
        await this.commitWrite({
          key: `checkup:${id}`,
          method: 'put',
          url: `/babies/${babyId}/checkups/${id}`,
          body: payload,
        })
        return
      }
      const { data } = await apiClient.post(`/babies/${babyId}/checkups`, payload)
      if (this.current?.id !== babyId) return
      const saved: Checkup = data.data
      this.checkups = [...this.checkups.filter((c) => c.id !== saved.id), saved].sort(
        (a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime(),
      )
    },

    async deleteCheckup(id: number) {
      await this.commitWrite({
        key: `checkup:${id}`,
        method: 'delete',
        url: `/babies/${this.current!.id}/checkups/${id}`,
      })
    },

    async fetchTemperatures() {
      const response = await this.getForCurrentBaby('temperatures')
      if (!response) return
      this.temperatures = withPendingChanges(
        response.data.data,
        this.offlineUpdates,
        response.babyId,
        'temperature',
      )
    },

    async createTemperature(payload: CreateTemperaturePayload) {
      return this.createLog('temperature', { ...payload })
    },

    async updateTemperature(id: number, payload: CreateTemperaturePayload) {
      return this.updateOrQueue('temperature', id, { ...payload })
    },

    // Mismo borrado optimista que deleteFeed() más abajo.
    async deleteTemperature(id: number) {
      const previous = this.timeline
      const previousDay = this.dayTimeline
      const previousTemperatures = this.temperatures
      const keep = (entry: TimelineEntry) => !(entry.type === 'temperature' && entry.data.id === id)
      this.timeline = this.timeline.filter(keep)
      this.dayTimeline = this.dayTimeline.filter(keep)
      this.temperatures = this.temperatures.filter((t) => t.id !== id)

      return this.deleteLocalFirst('temperature', id, () => {
        this.timeline = previous
        this.dayTimeline = previousDay
        this.temperatures = previousTemperatures
      })
    },

    /** Borrado "local primero": ya se quitó de la pantalla; se deja el borrado
     * en la cola, se envía por detrás y solo si el servidor lo rechaza de verdad
     * se restaura lo que se veía (`restore`) y se relanza el error. */
    async deleteLocalFirst(type: QueuedLogType, id: number, restore: () => void): Promise<void> {
      const babyId = this.current!.id
      this.queueDelete(type, id)
      try {
        await this.awaitVerdict(`delete:${type}:${id}`, () =>
          this.offlineUpdates.some(
            (u) => u.action === 'delete' && u.type === type && u.targetId === id,
          ),
        )
      } catch (error) {
        if (this.current?.id === babyId) restore()
        throw error
      }
    },

    // Optimistic: removed from `timeline` synchronously, before the
    // request even fires - a caregiver tapping delete on a phone with a
    // slow connection used to wait through TWO round-trips in sequence
    // (the DELETE itself, then a full re-fetch of the whole timeline)
    // before anything moved on screen, reported live as "se siente
    // lento". The DELETE response already tells us the row is gone;
    // nothing here needs the extra GET just to confirm what we already
    // know. `previous` is the exact prior array (not just the removed
    // row) so a failed request restores original ordering perfectly,
    // not a best-guess re-insertion.
    async deleteFeed(id: number) {
      const previous = this.timeline
      const previousDay = this.dayTimeline
      this.timeline = this.timeline.filter(
        (entry) => !(entry.type === 'feed' && entry.data.id === id),
      )
      this.dayTimeline = this.dayTimeline.filter(
        (entry) => !(entry.type === 'feed' && entry.data.id === id),
      )

      return this.deleteLocalFirst('feed', id, () => {
        this.timeline = previous
        this.dayTimeline = previousDay
      })
    },

    async deleteSleep(id: number) {
      const previous = this.timeline
      const previousDay = this.dayTimeline
      this.timeline = this.timeline.filter(
        (entry) => !(entry.type === 'sleep' && entry.data.id === id),
      )
      this.dayTimeline = this.dayTimeline.filter(
        (entry) => !(entry.type === 'sleep' && entry.data.id === id),
      )

      return this.deleteLocalFirst('sleep', id, () => {
        this.timeline = previous
        this.dayTimeline = previousDay
      })
    },

    async deleteDiaperChange(id: number) {
      const previous = this.timeline
      const previousDay = this.dayTimeline
      const previousRecent = this.recentDiaperChanges
      this.timeline = this.timeline.filter(
        (entry) => !(entry.type === 'diaper_change' && entry.data.id === id),
      )
      this.dayTimeline = this.dayTimeline.filter(
        (entry) => !(entry.type === 'diaper_change' && entry.data.id === id),
      )
      this.recentDiaperChanges = this.recentDiaperChanges.filter((c) => c.id !== id)

      return this.deleteLocalFirst('diaper_change', id, () => {
        this.timeline = previous
        this.dayTimeline = previousDay
        this.recentDiaperChanges = previousRecent
      })
    },

    async fetchGrowthMeasurements() {
      const response = await this.getForCurrentBaby('growth-measurements')
      if (!response) return
      this.growthMeasurements = response.data.data
      this.reapplyPendingWrites()
    },

    async fetchGrowthReference() {
      const response = await this.getForCurrentBaby('growth-reference')
      if (!response) return
      this.growthReference = response.data.data.curves
    },

    async createGrowthMeasurement(payload: CreateGrowthMeasurementPayload) {
      const babyId = this.current!.id
      const { data } = await apiClient.post(`/babies/${babyId}/growth-measurements`, payload)
      if (this.current?.id !== babyId) return
      this.growthMeasurements = upsertByDate(
        this.growthMeasurements,
        data.data,
        (m) => m.measured_at,
      )
    },

    async updateGrowthMeasurement(id: number, payload: CreateGrowthMeasurementPayload) {
      await this.commitWrite({
        key: `growth:${id}`,
        method: 'put',
        url: `/babies/${this.current!.id}/growth-measurements/${id}`,
        body: payload,
      })
    },

    async deleteGrowthMeasurement(id: number) {
      await this.commitWrite({
        key: `growth:${id}`,
        method: 'delete',
        url: `/babies/${this.current!.id}/growth-measurements/${id}`,
      })
    },

    async fetchVitaminDSchedule() {
      const response = await this.getForCurrentBaby('vitamin-d-schedule')
      if (!response) return
      this.vitaminDSchedule = response.data.data
      this.vitaminDRecentDoses = response.data.recent_doses
      this.reapplyPendingWrites()
    },

    async upsertVitaminDSchedule(payload: {
      enabled: boolean
      start_date: string
      end_date: string
    }) {
      // Con la pauta ya cargada es "local primero"; la primera vez (crearla)
      // necesita al servidor, que le pone identificador.
      if (this.vitaminDSchedule) {
        await this.commitWrite({
          key: `vitd-schedule:${this.current!.id}`,
          method: 'put',
          url: `/babies/${this.current!.id}/vitamin-d-schedule`,
          body: payload,
        })
        return
      }
      const babyId = this.current!.id
      const { data } = await apiClient.put(`/babies/${babyId}/vitamin-d-schedule`, payload)
      if (this.current?.id !== babyId) return
      this.vitaminDSchedule = data.data
    },

    async upsertVitaminDDose(date: string, given: boolean) {
      await this.commitWrite({
        key: `vitd-dose:${this.current!.id}:${date}`,
        method: 'put',
        url: `/babies/${this.current!.id}/vitamin-d-doses`,
        body: { date, given },
      })
    },

    /** Full history, unbounded by the 14-day window fetchVitaminDSchedule()
     * embeds. Lo usan Estadísticas (para "dadas/días transcurridos" sobre
     * toda la pauta) y la tarjeta de vitamina D del Dashboard cuando "Ritmo"
     * enseña un día fuera de esa ventana. */
    async fetchAllVitaminDDoses() {
      if (!this.current) {
        return
      }

      const babyId = this.current.id
      const { data } = await apiClient.get(`/babies/${babyId}/vitamin-d-doses`)
      // Cambió de bebé mientras tanto: esa respuesta ya no vale.
      if (this.current?.id !== babyId) return

      this.vitaminDAllDoses = data.data
      this.vitaminDAllDosesFor = babyId
      this.reapplyPendingWrites()
    },

    async fetchMilestones() {
      const response = await this.getForCurrentBaby('milestones')
      if (!response) return
      this.milestones = response.data.data
    },

    async createMilestone(payload: CreateMilestonePayload) {
      const form = new FormData()
      form.append('achieved_at', payload.achieved_at)
      form.append('title', payload.title)
      if (payload.category) {
        form.append('category', payload.category)
      }
      if (payload.description) {
        form.append('description', payload.description)
      }
      if (payload.photo) {
        form.append('photo', payload.photo)
      }

      const babyId = this.current!.id
      const { data } = await apiClient.post(`/babies/${babyId}/milestones`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      if (this.current?.id !== babyId) return
      this.milestones = upsertByDate(this.milestones, data.data, (m) => m.achieved_at)
    },

    // POST, not PUT - a multipart request carrying a replacement photo
    // needs Laravel's method-spoofing to reach a PUT route at all, since
    // PHP never parses a PUT request's multipart body into $_FILES. See
    // the matching note on this same route in api/routes/api.php.
    async updateMilestone(id: number, payload: UpdateMilestonePayload) {
      const form = new FormData()
      form.append('achieved_at', payload.achieved_at)
      form.append('title', payload.title)
      if (payload.category) {
        form.append('category', payload.category)
      }
      if (payload.description) {
        form.append('description', payload.description)
      }
      if (payload.photo) {
        form.append('photo', payload.photo)
      } else if (payload.removePhoto) {
        form.append('remove_photo', '1')
      }

      const babyId = this.current!.id
      const { data } = await apiClient.post(`/babies/${babyId}/milestones/${id}`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      if (this.current?.id !== babyId) return
      this.milestones = upsertByDate(this.milestones, data.data, (m) => m.achieved_at)
    },

    // A single toggle endpoint, not separate like/unlike actions - the
    // backend flips whatever the current user's state already is.
    async toggleMilestoneLike(id: number) {
      await apiClient.post(`/babies/${this.current!.id}/milestones/${id}/like`)
      await this.fetchMilestones()
    },

    async deleteMilestone(id: number) {
      const babyId = this.current!.id
      const previous = this.milestones
      this.milestones = this.milestones.filter((m) => m.id !== id)

      try {
        await apiClient.delete(`/babies/${babyId}/milestones/${id}`)
      } catch (error) {
        if (this.current?.id === babyId) this.milestones = previous
        throw error
      }
    },

    async fetchSleepPrediction() {
      // La zona horaria del móvil: el servidor la necesita para saber
      // qué sueños son de noche (trabaja en UTC).
      const response = await this.getForCurrentBaby('sleep-prediction', {
        params: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      })
      if (!response) return
      this.sleepPrediction = response.data.data
    },

    async fetchFeedPrediction() {
      const response = await this.getForCurrentBaby('feed-prediction')
      if (!response) return
      this.feedPrediction = response.data.data
    },

    async fetchContractions(): Promise<void> {
      const epoch = queueDrainEpoch
      const response = await this.getForCurrentBaby('contractions')
      if (!response) return
      this.contractions = withPendingContractions(
        response.data.data,
        this.offlineQueue,
        this.offlineUpdates,
        response.babyId,
      )
      // Algo terminó de enviarse mientras tanto: esta lista puede ser de antes.
      if (epoch !== queueDrainEpoch) await this.fetchContractions()
    },

    /** La hora la pone el móvil, en el instante del toque: la misma que pondrá el fin.
     * Antes la ponía el servidor al recibirla, y con la API despertando la contracción
     * empezaba medio minuto tarde. */
    async startContraction() {
      return this.createLog('contraction', {
        started_at: new Date().toISOString(),
        ended_at: null,
        intensity: 0,
      })
    },

    async updateContraction(
      id: number,
      payload: UpdateContractionPayload,
    ): Promise<'saved' | 'queued'> {
      return this.updateOrQueue('contraction', id, { ...payload })
    },

    /** Vuelve a apuntar una contracción recién borrada (el "Deshacer" del aviso). */
    async restoreContraction(contraction: Contraction): Promise<'saved' | 'queued'> {
      const { started_at, ended_at, intensity } = contraction
      return this.createLog('contraction', { started_at, ended_at, intensity })
    },

    async deleteContraction(id: number): Promise<void> {
      if (id < 0) {
        const clientUuid =
          this.offlineQueue.find((log) => log.tempId === id)?.clientUuid ?? leftTheQueue.get(id)
        const sent = this.contractions.find((c) => c.id > 0 && c.client_uuid === clientUuid)
        if (clientUuid && sent) return this.deleteContraction(sent.id)
        if (clientUuid) this.deleteQueued(clientUuid)
        return
      }

      const previous = this.contractions
      this.contractions = this.contractions.filter((c) => c.id !== id)
      await this.deleteLocalFirst('contraction', id, () => {
        this.contractions = previous
        this.reapplyPendingContractions()
      })
    },

    // Bulk reset for a false alarm, not a per-row action - see the
    // confirmation in ContractionsView.vue. Necesita conexión; lo que siguiera en la
    // cola se va con las demás.
    async deleteAllContractions() {
      const babyId = this.current!.id
      await apiClient.delete(`/babies/${babyId}/contractions`)
      this.offlineUpdates = this.offlineUpdates.filter(
        (u) => !(u.type === 'contraction' && u.babyId === babyId),
      )
      saveUpdates(this.offlineUpdates)
      for (const log of this.offlineQueue) {
        if (log.type === 'contraction' && log.babyId === babyId) this.deleteQueued(log.clientUuid)
      }
      if (this.current?.id === babyId) this.contractions = []
    },

    // Returns the raw PDF as a Blob rather than triggering the download
    // itself - the API is Bearer-token auth, not cookies, so a plain
    // <a href> to this URL wouldn't carry the Authorization header; the
    // view turns this into an object URL and a temporary download link.
    async exportContractionsPdf(): Promise<Blob> {
      const { data } = await apiClient.get(`/babies/${this.current!.id}/contractions/export`, {
        responseType: 'blob',
        // La edad y la hora del PDF van en la zona horaria de quien lo pide, no en la del servidor.
        params: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
      })
      return data
    },

    // The full history of each, for StatsView.vue - `feeds`/
    // `diaper-changes` already return everything with no `since` filter
    // (unlike `sleeps`, which defaults to the same unfiltered behavior
    // when called with none here), so no new backend endpoint was
    // needed for this. Fetched in parallel, once, when the stats page
    // mounts.
    async fetchStatsData() {
      if (!this.current) {
        return
      }

      const babyId = this.current.id
      // Cada lista se guarda en cuanto llega: que falle una no deja sin las demás. El
      // primer error se relanza al final, para que la pantalla avise.
      const isCurrent = () => this.current?.id === babyId
      const results = await Promise.allSettled([
        apiClient.get(`/babies/${babyId}/sleeps`).then(({ data }) => {
          if (isCurrent()) this.statsSleeps = data.data
        }),
        apiClient.get(`/babies/${babyId}/feeds`).then(({ data }) => {
          if (isCurrent()) this.statsFeeds = data.data
        }),
        apiClient.get(`/babies/${babyId}/diaper-changes`).then(({ data }) => {
          if (isCurrent()) this.statsDiaperChanges = data.data
        }),
        apiClient.get(`/babies/${babyId}/temperatures`).then(({ data }) => {
          if (isCurrent()) this.statsTemperatures = data.data
        }),
      ])
      const failed = results.find((result) => result.status === 'rejected')
      if (failed) throw failed.reason
    },

    // Same reasoning as exportContractionsPdf() for returning a Blob
    // instead of triggering the download itself. Unlike that one, this
    // is a POST with a body - the export doesn't recompute anything
    // server-side, it renders exactly what StatsView.vue already
    // computed (see ExportStatsRequest.php's own docblock on why: the
    // hour-bucket math needs the caregiver's real local timezone,
    // which Laravel has no way to know).
    async exportStatsPdf(payload: StatsExportPayload): Promise<Blob> {
      const { data } = await apiClient.post(
        `/babies/${this.current!.id}/stats/export`,
        { ...payload, tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
        { responseType: 'blob' },
      )
      return data
    },
  },
})
