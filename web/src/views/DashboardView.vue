<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import {
  useBabiesStore,
  type BabySex,
  type DiaperChange,
  type EarlyBootstrap,
  type RecentDiaperChange,
  type DiaperResidueColor,
  type DiaperSize,
  type DiaperType,
  type Feed,
  type FeedType,
  type GrowthMeasurement,
  type MilestoneCategory,
  type MilkType,
  type Region,
  type Sleep,
  type Temperature,
  type TemperatureMethod,
  type TimelineEntry,
} from '@/stores/babies'
import { useToastStore } from '@/stores/toast'
import { useFeedback } from '@/composables/useFeedback'
import { needsFullVitaminDHistory, VITAMIN_D_RECENT_DAYS } from '@/composables/useVitaminDReminder'
import ActionBar from '@/components/ActionBar.vue'
import AppMark from '@/components/AppMark.vue'
import BabyOnboardingWizard from '@/components/BabyOnboardingWizard.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import DailyAlertsCard from '@/components/DailyAlertsCard.vue'
import VaccinationsLinkCard from '@/components/VaccinationsLinkCard.vue'
import DailyRhythm from '@/components/DailyRhythm.vue'
import DateTimeWheel from '@/components/DateTimeWheel.vue'
import DeleteButton from '@/components/DeleteButton.vue'
import EntryCard from '@/components/EntryCard.vue'
import MilestoneStories from '@/components/MilestoneStories.vue'
import MilestoneStoryViewer from '@/components/MilestoneStoryViewer.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import TemperatureCard from '@/components/TemperatureCard.vue'
import TodaySummary from '@/components/TodaySummary.vue'
import SoundsLinkCard from '@/components/SoundsLinkCard.vue'
import StatsLinkCard from '@/components/StatsLinkCard.vue'
import VitaminDReminderCard from '@/components/VitaminDReminderCard.vue'
import { ALL_CATEGORIES, categoryBg, categoryText, type Category } from '@/lib/category'
import { DIAPER_PEE_COLOR, DIAPER_RESIDUE_COLOR_HEX } from '@/lib/diaperResidueColor'
import { MILK_TYPE_DROPLET_FILL } from '@/lib/milkType'
import { milestoneCategories, milestoneCategoryEmoji } from '@/lib/milestoneCategory'
import { nowForInput, toLocalInputValue, toUtcIso } from '@/lib/datetimeInput'
import { FEED_DURATION_OPTIONS, feedMinutesForElapsed } from '@/lib/feedDuration'
import { waitAtMost } from '@/lib/waitAtMost'
import { getBabyAge } from '@/lib/babyAge'
import { isUnderThreeMonths, recentTemperatures } from '@/lib/temperature'
import { computeDailyAlerts } from '@/lib/dailyAlerts'
import { isNetworkError } from '@/lib/offlineQueue'
import { usePendingWritesStore } from '@/stores/pendingWrites'
import {
  formatPredictionAt,
  formatPredictionRange,
  isPredictionOverdue,
} from '@/lib/predictionRange'
import {
  ageInMonths,
  awakeSince,
  formatMinutesShort,
  formatWakeRange,
  wakeWindowReference,
} from '@/lib/sleepReference'
import { REGIONS, nextUpcoming } from '@/lib/vaccinations'
import {
  addDays,
  formatWeekdayDateLabel,
  formatWeekdayShortDateLabel,
  parseDateOnly,
  toDateOnlyString,
  todayDateOnlyString,
} from '@/lib/localDate'
import {
  apiClient,
  connectionErrorMessage,
  extractValidationMessage,
  requestErrorMessage,
} from '@/lib/api'
import { shrinkPhoto } from '@/lib/shrinkPhoto'
import {
  entryCategory,
  entryDiaperSizeLabel,
  entryDuration,
  entryEndTime,
  entryMilkDroplet,
  entryPeeDroplet,
  entryPoopColor,
  entrySleepEmoji,
  entrySleepPulsing,
  entryTemperatureBadge,
  entryTemperatureGauge,
  entryTitle,
  formatCelsius,
  filterTimelineToDay,
  formatTime,
  groupTimelineByDay,
  type DayCounts,
  type TimelineListItem,
} from '@/lib/timelineEntry'
import { formatDurationMinutes } from '@/lib/formatNumber'

const auth = useAuthStore()
const babies = useBabiesStore()
const toast = useToastStore()
const feedback = useFeedback()
const { t, locale } = useI18n()

const dateLocale = computed(() => (locale.value === 'es' ? 'es-ES' : 'en-GB'))

// Nothing logged for a baby can predate its own birth - used as `min` on
// every quick-log date field below. `undefined` (not set) when the baby
// has no birth_date yet, since there's nothing to compare against.
const minDate = computed(() => babies.current?.birth_date ?? undefined)
const minDateTime = computed(() => (minDate.value ? `${minDate.value}T00:00` : undefined))

// Con una foto guardada de la última vez (lib/snapshot.ts) se pinta al
// instante y se refresca por detrás, en vez de esperar al servidor -que si
// estaba dormido tarda ~12 s- con la pantalla en "cargando".
const loading = ref(!babies.hydratedFromSnapshot)
const loadError = ref(false)

// Reloj de la pantalla: avanza con el sondeo y al volver a la app (syncTimeline).
// `today` sale de él, así que cambia solo al pasar la medianoche. Un `computed` que
// llame a todayDateOnlyString() sin más se queda con el valor de cuando se calculó.
const now = ref(new Date())
const today = computed(() => toDateOnlyString(now.value))

// Shared by the initial mount and by create/join below - without this,
// joining a baby that already has real history (the whole point of
// joining one instead of starting fresh) left the timeline/growth/
// milestones/prediction empty until a manual reload, since onMounted
// only ever runs once and babies.current turning non-null afterwards
// doesn't re-trigger it. Found live: looked like nothing had synced,
// when the join itself had actually worked.
// Lo máximo que el arranque espera a que se envíe lo pendiente antes de pedir los datos.
const FLUSH_WAIT_MS = 3_000

async function loadBabyData(early: EarlyBootstrap | null = null) {
  // Con la foto guardada ya a la vista no se vuelve a la pantalla de carga.
  if (!babies.hydratedFromSnapshot) loading.value = true
  // A baby switch (or fresh load) always lands back on today's rhythm,
  // not wherever the previous baby's navigation happened to be left.
  now.value = new Date()
  rhythmDate.value = today.value
  rhythmDayStatus.value = 'ready'

  try {
    // Lo que quedó en cola de la última vez sin conexión, antes de pedir
    // la línea temporal (así ya viene incluido).
    // Con la API dormida el envío de lo pendiente puede tardar 30 s o más: se
    // espera un margen corto y, si no ha terminado, se sigue con lo del
    // servidor (lo que aún está en cola se ve igual, ver applyTimeline) y se
    // refresca la lista cuando el envío acabe, en vez de dejar todo parado.
    const flushing = flushQueue().catch(() => {})
    const flushedInTime = await waitAtMost(flushing, FLUSH_WAIT_MS)
    if (!flushedInTime) {
      void flushing.then(() => babies.fetchTimeline(true)).catch(() => {})
    }
    // Una sola petición con todo lo del Dashboard (ver fetchBootstrap).
    // Las vacunas solo vienen si están activadas para este bebé - si no,
    // se vacía lo del bebé anterior.
    await babies.fetchBootstrap(early)
  } finally {
    loading.value = false
  }
}

// --- "Ritmo": navegación por día ---
//
// `babies.timeline` is always "most recent N overall" (see
// TimelineController) and live-polled every 5s while this view is
// open - exactly right for today, but wrong for a previous day once
// more than that many things have happened since (older entries fall
// off the top-N before they'd ever reach that day). Browsing to a
// previous day fetches that day specifically into `babies.dayTimeline`
// instead, which `rhythmTimeline` below switches to.
const rhythmDate = ref(today.value)
const isRhythmToday = computed(() => rhythmDate.value === today.value)
const rhythmDayStatus = ref<'ready' | 'loading' | 'error'>('ready')

// Con la app abierta (o minimizada) al pasar la medianoche, quien miraba "hoy" sigue
// mirando hoy: sin esto el resumen, el ritmo y la vitamina D se quedaban en el día
// anterior, y "Dar" apuntaba la dosis en la fecha de ayer. Un día pasado elegido a
// mano no se toca.
watch(today, (current, previous) => {
  if (rhythmDate.value === previous) rhythmDate.value = current
})
// There's nothing to browse further back than the baby's own birth
// date - a day before that would just show an empty "Ritmo" with no
// real reason to ever land there.
const isRhythmBirthDay = computed(() => rhythmDate.value === babies.current?.birth_date)
const rhythmTimeline = computed(() => (isRhythmToday.value ? babies.timeline : babies.dayTimeline))

// The flat "Línea temporal" list below reuses `rhythmTimeline` too - a
// day separator between entries makes sense in both of its modes: on
// "hoy" it's still "most recent N overall", which can span into
// yesterday once N entries have piled up today; on a past day it's a
// single calendar day, so at most one separator ever renders, acting
// as a day label for the whole list. `en-CA` gives a stable
// yyyy-mm-dd grouping key independent of `dateLocale`, which is only
// used for the displayed label - same pattern as ContractionTimeline.vue.
//
// On a past day, `babies.dayTimeline` is deliberately wider than the
// exact local calendar day (see TimelineController): its range starts
// a day early to catch a sleep spanning midnight into the requested
// day, computed against UTC day boundaries on the backend, not the
// browser's local ones. Whenever the local timezone isn't UTC (e.g.
// Europe/Madrid, UTC+1/+2), that widened UTC window leaks entries from
// the *local* day before and after into the response - `DailyRhythm.vue`
// already clips its own bars to `[start, end)` in local time for
// exactly this reason, but this list rendered the raw response
// unfiltered. Same clip here.
const visibleTimeline = computed<TimelineEntry[]>(() =>
  isRhythmToday.value
    ? rhythmTimeline.value
    : filterTimelineToDay(rhythmTimeline.value, rhythmDate.value),
)

const groupedTimeline = computed<TimelineListItem[]>(() =>
  groupTimelineByDay(
    visibleTimeline.value,
    (at) => formatWeekdayDateLabel(at, dateLocale.value),
    isRhythmToday.value ? undefined : parseDateOnly(rhythmDate.value),
    (at) => formatWeekdayShortDateLabel(at, dateLocale.value),
  ),
)

// "12 registros · 2 h 15 min de pecho · 240 ml de biberón": el número de tomas
// ya está en las tarjetas del resumen, así que aquí va cuánto tiempo estuvo al
// pecho y cuánto biberón tomó ese día; cada parte solo si hubo.
function dayCountsText(counts: DayCounts): string {
  const parts = [t('dashboard.timeline.dayCounts.entries', counts.entries)]
  if (counts.breastMinutes > 0) {
    parts.push(
      t('dashboard.timeline.dayCounts.breast', {
        time: formatDurationMinutes(counts.breastMinutes),
      }),
    )
  }
  if (counts.bottleMl > 0) {
    parts.push(t('dashboard.timeline.dayCounts.bottle', { ml: counts.bottleMl }))
  }
  return parts.join(' · ')
}

// La tarjeta de vitamina D sigue al día de "Ritmo" (ver
// VitaminDReminderCard). Las dosis de los últimos 14 días llegan con la
// pauta; para un día más antiguo (dentro de la pauta) hace falta el historial
// completo, que se pide una vez por bebé (el store recuerda de quién es).
// Mientras no llega, o si falla, la tarjeta se oculta en vez de decir "sin
// marcar"; se reintenta al volver a tocar el día, el bebé o la pauta.
let vitaminDHistoryRequested: number | null = null

watch(
  [
    rhythmDate,
    () => babies.current?.id,
    () => babies.vitaminDSchedule,
    () => babies.vitaminDAllDosesFor,
  ],
  ([day, babyId, schedule, loadedFor]) => {
    if (!babyId || !schedule?.enabled) return
    if (day < schedule.start_date || day > schedule.end_date) return
    if (!needsFullVitaminDHistory(day)) return
    if (loadedFor === babyId || vitaminDHistoryRequested === babyId) return

    vitaminDHistoryRequested = babyId
    babies
      .fetchAllVitaminDDoses()
      .catch(() => {})
      .finally(() => {
        vitaminDHistoryRequested = null
      })
  },
)

// Un solo sitio para cambiar de día (flechas y selector): fija el día y, si no es hoy,
// trae su historial. Mientras llega, o si falla (sin conexión, Render despertando), la
// pantalla lo dice: un día sin cargar no es un día sin registros.
async function goToRhythmDay(day: string) {
  rhythmDate.value = day
  rhythmDayStatus.value = 'ready'
  if (isRhythmToday.value) return

  const known = babies.showDayFromTimeline(day)
  if (!known) rhythmDayStatus.value = 'loading'

  try {
    await babies.fetchDayTimeline(day)
    if (rhythmDate.value === day) rhythmDayStatus.value = 'ready'
  } catch {
    if (rhythmDate.value === day && !known) rhythmDayStatus.value = 'error'
  }
}

/** El texto en lugar de "no hay nada registrado" mientras el día no está cargado. */
const rhythmDayNotice = computed(() => {
  if (isRhythmToday.value || rhythmDayStatus.value === 'ready') return undefined
  return rhythmDayStatus.value === 'loading'
    ? t('dashboard.rhythm.dayLoading')
    : t('dashboard.rhythm.dayError')
})

async function onRhythmPrevDay() {
  if (isRhythmBirthDay.value) return

  await goToRhythmDay(addDays(rhythmDate.value, -1))
}

async function onRhythmNextDay() {
  if (isRhythmToday.value) return

  await goToRhythmDay(addDays(rhythmDate.value, 1))
}

// Salto directo a un día desde el selector de fecha de "Ritmo". Se vuelve a
// comprobar el rango aunque el input ya lo limita: el valor también se puede
// escribir a mano.
async function onRhythmSelectDay(day: string) {
  const birth = babies.current?.birth_date
  if (day > todayDateOnlyString() || (birth && day < birth)) return

  await goToRhythmDay(day)
}

// Also the retry action below - without a try/catch here, a failed
// fetchCurrent() (offline, or the API "despertando" after ~50s of
// inactivity on Render's free tier, see the README) left `loading` at
// its initial `true` forever: neither branch below ever ran, so the
// user was stuck on the loading screen with no error and no way out
// but a manual page reload.
// Atajos del icono de la app instalada (manifest.webmanifest > shortcuts): al
// mantener pulsado el icono se ofrece "+ Toma", "+ Sueño" y "+ Pañal", que abren
// la app con `?atajo=toma|sueno|panal`. Se abre el mismo formulario de registro
// rápido que los botones de la barra, en cuanto hay un bebé (el de la foto
// guardada vale, sin esperar a la red: de noche y sin cobertura es justo cuando
// más se usa). El parámetro se quita de la URL al leerlo, para que recargar no
// lo repita.
const SHORTCUT_SHEETS = { toma: 'feed', sueno: 'sleep', panal: 'diaper' } as const
let pendingShortcut: (typeof SHORTCUT_SHEETS)[keyof typeof SHORTCUT_SHEETS] | null = null

function readShortcutFromUrl() {
  const url = new URL(window.location.href)
  const wanted = url.searchParams.get('atajo')
  if (wanted === null) return

  url.searchParams.delete('atajo')
  window.history.replaceState(window.history.state, '', url)
  pendingShortcut = SHORTCUT_SHEETS[wanted as keyof typeof SHORTCUT_SHEETS] ?? null
}

function openPendingShortcut() {
  if (!pendingShortcut || !babies.current) return

  const sheet = pendingShortcut
  pendingShortcut = null
  openSheet(sheet)
}

async function initDashboard() {
  loading.value = !babies.hydratedFromSnapshot
  loadError.value = false

  readShortcutFromUrl()
  openPendingShortcut()

  // En paralelo con `/babies`: el bebé ya se sabe (el de la foto guardada, o
  // el último activo), así que la petición grande no espera a la pequeña.
  const early = babies.startEarlyBootstrap()

  try {
    await babies.fetchCurrent()
  } catch {
    // Sin servidor pero con la foto guardada a la vista: se queda eso (y
    // el aviso de datos guardados), no la pantalla de error.
    loadError.value = !babies.hydratedFromSnapshot
    loading.value = false

    return
  }

  openPendingShortcut()

  if (babies.current) {
    // loadBabyData() itself only has a `finally` (its two other callers,
    // onBabyWizardCreated/onJoinBaby, already catch its rejection
    // themselves - the wizard's own babies.create() only emits `created`
    // on success, and onJoinBaby shows its own joinError) - uncaught here, a
    // failed Promise.all (any of timeline/growth/milestones/prediction/
    // sleeps) left `loading` false again via that `finally` but with no
    // error shown, rendering the dashboard shell over silently empty
    // sections instead of the same retry screen as a fetchCurrent()
    // failure above.
    try {
      await loadBabyData(early)
    } catch {
      loadError.value = !babies.hydratedFromSnapshot
    }
  } else {
    loading.value = false
  }
}

onMounted(initDashboard)

// --- Onboarding: crear o unirse a un bebé ---
// Creating one is BabyOnboardingWizard's own job now (step-by-step,
// Napper-style, calls babies.create() itself) - this just reacts once
// it's done. Joining with an invite code stays a plain one-field form
// here, unchanged.

async function onBabyWizardCreated() {
  toast.show(t('dashboard.onboarding.toastCreated'))
  closeSheet()
  await loadCurrentBaby()
}

// Only the "Añadir otro bebé" sheet's instance needs a ref - it's reset
// on open (see openSheet below) since it stays mounted across opens like
// every other sheet's fields; the full-screen onboarding one unmounts for
// good the moment a baby exists, so it never needs resetting.
const addBabyWizardRef = ref<InstanceType<typeof BabyOnboardingWizard> | null>(null)

const inviteCodeInput = ref('')
const joiningBaby = ref(false)
const joinError = ref<string | null>(null)

async function onJoinBaby() {
  joinError.value = null
  joiningBaby.value = true

  try {
    await babies.join(inviteCodeInput.value)
    toast.show(
      t('dashboard.onboarding.toastJoined', {
        name: babies.current?.name ?? t('dashboard.defaultBabyName'),
      }),
    )
    closeSheet()
    await loadCurrentBaby()
  } catch (error) {
    joinError.value = connectionErrorMessage(error) ?? t('dashboard.onboarding.joinError')
  } finally {
    joiningBaby.value = false
  }
}

async function onSwitchBaby(id: number) {
  if (id === babies.current?.id) return

  // El guard de arriba ya descarta re-tocar el bebé ya activo, así que
  // esto solo suena en un cambio real - mismo criterio que
  // SegmentedControl.vue, sin repetir la comparación.
  feedback.select()
  babies.switchBaby(id)
  await loadCurrentBaby()
}

/** Carga los datos del bebé que acaba de pasar a ser el actual. Si no se puede (sin
 * conexión), `babies.dataMissing` sigue puesto: la pantalla lo avisa y el sondeo lo
 * reintenta; mientras tanto se puede registrar, que va a la cola de ese bebé. */
async function loadCurrentBaby() {
  try {
    await loadBabyData()
  } catch {
    // ver arriba: el aviso sale de `dataMissing`
  }
}

// --- Sincronización entre cuidadores: sondeo periódico de la línea
// temporal, mismo patrón que el import de BGG en LudoDex - sin
// websockets ni infraestructura nueva. ---
let pollTimer: ReturnType<typeof setInterval> | undefined

// Cada sondeo es una petición a la API y varias consultas a la base de
// datos (Neon, con 5 GB/mes de transferencia en el plan gratuito): cada
// 15 s en vez de 5 s, y nada mientras la app no se ve (pestaña de fondo,
// móvil bloqueado) - al volver a ella se refresca en el momento.
const POLL_INTERVAL_MS = 15_000

// El sondeo es condicional (ETag, ver fetchTimeline): casi siempre el
// servidor contesta 304 sin cuerpo. Cada FULL_REFRESH_EVERY sondeos se pide
// la lista completa igualmente, por si alguna vez la huella no notara un
// cambio.
const FULL_REFRESH_EVERY = 10
let pollCount = 0

async function syncTimeline() {
  now.value = new Date()
  if (!babies.current) return

  // Best-effort background sync - a failed poll (offline, API asleep)
  // isn't worth interrupting the user over, the next tick just tries
  // again. Without this catch, a rejected fetchTimeline() here was an
  // unhandled promise rejection.
  try {
    // Igual que al arrancar (loadBabyData): el envío de lo pendiente no frena la
    // petición de la lista más de FLUSH_WAIT_MS.
    const flushing = flushQueue()
    await waitAtMost(flushing, FLUSH_WAIT_MS)
    pollCount += 1
    if (babies.dataMissing && !loading.value) await babies.fetchBootstrap()
    else await babies.fetchTimeline(pollCount % FULL_REFRESH_EVERY === 0)
    await flushing
    await retryRhythmDay()
  } catch {
    // ignored, see comment above
  }
}

/** El día pasado que no se pudo cargar se vuelve a pedir con el sondeo. */
async function retryRhythmDay() {
  if (!isRhythmToday.value && rhythmDayStatus.value === 'error') {
    await goToRhythmDay(rhythmDate.value)
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') syncTimeline()
}

onMounted(() => {
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'hidden') return
    syncTimeline()
  }, POLL_INTERVAL_MS)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
})

// --- Registro sin conexión (lib/offlineQueue.ts) ---

const isOnline = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
const pendingWrites = usePendingWritesStore()
const pendingCount = computed(
  () => babies.offlineQueue.length + babies.offlineUpdates.length + pendingWrites.count,
)

// Si lo guardado sigue sin actualizarse a los pocos segundos y hay conexión, casi
// siempre es la API dormida (Render tarda hasta ~30 s en arrancar): el aviso lo
// dice, en vez de un "actualizando…" que parece colgado.
const API_WAKING_AFTER_MS = 6000
const apiWaking = ref(false)
let apiWakingTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => babies.hydratedFromSnapshot,
  (stale) => {
    clearTimeout(apiWakingTimer)
    apiWaking.value = false
    if (stale) apiWakingTimer = setTimeout(() => (apiWaking.value = true), API_WAKING_AFTER_MS)
  },
  { immediate: true },
)
onUnmounted(() => clearTimeout(apiWakingTimer))

// Envía lo que haya en cola; avisa si el servidor rechazó alguno (p.ej.
// una fecha que ya no es válida) - se descarta, no se reintenta.
async function flushQueue() {
  if (pendingCount.value === 0) return
  const logs = await babies.flushOfflineQueue()
  const changes = await pendingWrites.flush(apiClient)
  const sent = logs.sent + changes.sent
  if (sent > 0) toast.show(t('offline.sent', { count: sent }, sent))
}

async function onOnline() {
  isOnline.value = true
  try {
    await flushQueue()
    // Al volver la conexión: la lista completa, sin condicional.
    if (babies.dataMissing && !loading.value) await babies.fetchBootstrap()
    else await babies.fetchTimeline(true)
    await retryRhythmDay()
  } catch {
    // el sondeo lo reintenta
  }
}

function onOffline() {
  isOnline.value = false
}

// Sin conexión, editar o borrar algo ya guardado no puede funcionar:
// un mensaje claro en vez del genérico "No se ha podido guardar".
function saveErrorMessage(error: unknown): string {
  return (
    extractValidationMessage(error) ??
    (isNetworkError(error) ? t('offline.needsConnection') : t('dashboard.saveError'))
  )
}

onUnmounted(() => {
  clearInterval(pollTimer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('offline', onOffline)
})

// --- Hojas inferiores: una por cada botón de la barra de acciones, más
// el ajuste de sexo/fecha de nacimiento del bebé. ---

type Sheet = Category | 'settings' | 'addBaby' | 'vitaminDHistory' | null
const activeSheet = ref<Sheet>(null)

function openSheet(sheet: Exclude<Sheet, null>) {
  if (sheet === 'feed') {
    feedType.value = 'pecho'
    feedSide.value = 'izquierdo'
    feedMilkType.value = 'leche'
    // '10' (not '') - matches the field's own min="1" and the
    // stepper's +/-10 unit. An empty field next to a stepper read as
    // broken/incomplete rather than "not filled in yet".
    feedAmountMl.value = '10'
    feedStartedAt.value = nowForInput()
    // Preselecciona la duración por defecto del perfil (Tu cuenta) solo
    // al crear - solo tiene efecto visible una vez se elige "Pecho",
    // igual que el propio selector.
    feedDurationMinutes.value = auth.user?.default_feed_duration_minutes ?? null
    editingFeedId.value = null
  } else if (sheet === 'sleep') {
    sleepStartedAt.value = nowForInput()
    sleepEndedAt.value = nowForInput()
    sleepStillOngoing.value = true
    editingSleepId.value = null
  } else if (sheet === 'diaper') {
    diaperType.value = 'mojado'
    diaperResidueColor.value = ''
    // Preselecciona la talla por defecto del perfil (Tu cuenta) solo al
    // crear - editar un pañal existente siempre muestra su propia talla
    // ya guardada (ver openDiaperEdit()), nunca este valor.
    diaperSize.value = auth.user?.default_diaper_size ?? ''
    diaperChangedAt.value = nowForInput()
    editingDiaperId.value = null
  } else if (sheet === 'temperature') {
    temperatureCelsius.value = '37.0'
    // Lugar preferido del perfil (Tu cuenta), solo al crear - igual que
    // la talla de pañal por defecto.
    temperatureMethod.value = auth.user?.default_temperature_method ?? ''
    temperatureMeasuredAt.value = nowForInput()
    editingTemperatureId.value = null
  } else if (sheet === 'growth') {
    growthMeasuredAt.value = todayDateOnlyString()
    growthWeightKg.value = ''
    growthHeightCm.value = ''
    growthHeadCircumferenceCm.value = ''
    growthError.value = null
    editingGrowthId.value = null
  } else if (sheet === 'milestone') {
    milestoneAchievedAt.value = todayDateOnlyString()
    milestoneCategory.value = null
    milestoneTitle.value = ''
    milestoneDescription.value = ''
    milestonePhoto.value = null
    editingMilestoneId.value = null
    milestoneExistingPhotoUrl.value = null
    milestoneRemovePhoto.value = false
    lastSuggestedTitle.value = ''
  } else if (sheet === 'settings') {
    babySex.value = babies.current?.sex ?? ''
    babyBirthDate.value = babies.current?.birth_date ?? ''
    confirmingLeave.value = false
    leaveError.value = null
    // Pre-filled from the existing schedule when editing one, or
    // today/+1 year (the standard pauta length) when activating for
    // the first time - both editable before saving.
    vitaminDEnabled.value = babies.vitaminDSchedule?.enabled ?? false
    vitaminDStartDate.value = babies.vitaminDSchedule?.start_date ?? todayDateOnlyString()
    vitaminDEndDate.value = babies.vitaminDSchedule?.end_date ?? addDays(todayDateOnlyString(), 365)
    vaccinationsEnabled.value = babies.current?.vaccinations_enabled ?? false
    babyRegion.value = babies.current?.region ?? ''
  } else if (sheet === 'addBaby') {
    addBabyWizardRef.value?.reset()
    inviteCodeInput.value = ''
    joinError.value = null
  }

  activeSheet.value = sheet
}

function closeSheet() {
  activeSheet.value = null
}

// closeSheet() también se llama tras un guardado con éxito (ya tiene su
// propio tap/success) - esta envoltura es solo para los botones
// "Cancelar" en sí, donde sí tiene sentido el sonido/vibración propios
// de cancelar.
function cancelSheet() {
  feedback.cancel()
  closeSheet()
}

// null en el usuario = las 5 visibles (valor por defecto, sin
// personalizar) - el mismo significado que usa el backend.
// `milestones_enabled` apaga el apartado entero (sección "Hitos" +
// acceso rápido), por encima de lo que diga `action_bar_categories` -
// mismo nivel que sounds_enabled/stats_enabled sobre sus propias
// tarjetas de enlace, pero aplicado aquí porque milestone, a
// diferencia de Sonidos/Estadísticas, sí es una de las 5 categorías de
// la barra de accesos personalizable.
const enabledCategories = computed<Category[]>(() => {
  const stored = auth.user?.action_bar_categories ?? [...ALL_CATEGORIES]
  return auth.user?.milestones_enabled === false
    ? stored.filter((category) => category !== 'milestone')
    : stored
})

const actionBarItems = computed(() => {
  const allItems: { category: Category; label: string }[] = [
    { category: 'feed', label: t('dashboard.quickLog.feed') },
    { category: 'sleep', label: t('dashboard.quickLog.sleep') },
    { category: 'diaper', label: t('dashboard.quickLog.diaper') },
    { category: 'growth', label: t('dashboard.quickLog.growth') },
    { category: 'milestone', label: t('dashboard.quickLog.milestone') },
    { category: 'temperature', label: t('dashboard.quickLog.temperatureShort') },
  ]
  return allItems.filter((item) => enabledCategories.value.includes(item.category))
})

// --- Registro rápido: toma ---

const feedType = ref<FeedType>('pecho')
const feedSide = ref<'izquierdo' | 'derecho' | 'ambos'>('izquierdo')
const feedMilkType = ref<MilkType>('leche')
const feedAmountMl = ref('')
const feedStartedAt = ref('')
// Minutos, no un ended_at absoluto - se deriva de feedStartedAt + esto al
// enviar el formulario (ver onSubmitFeed), así que si se toca la hora de
// inicio sin tocar la duración, el fin se mueve con ella en vez de quedar
// fijo en un instante ya pasado. null = "sin indicar" (no todo el mundo
// cronometra la toma), no 0.
const feedDurationMinutes = ref<number | null>(null)
const savingFeed = ref(false)

// Stepper flanking the plain number input, not replacing it - a round
// +/-10ml nudge covers the common case (topping up a bottle amount
// mid-registro) without losing the ability to type an exact odd
// number (87ml, say) that a stepper alone could never reach in one tap.
function adjustFeedAmount(deltaMl: number) {
  const current = Number(feedAmountMl.value) || 0
  feedAmountMl.value = String(Math.max(0, current + deltaMl))
}

// Holding a stepper button repeats the nudge instead of requiring one
// tap per 10ml - a short delay before the first repeat (so a normal
// quick tap never double-fires), then a steady interval. Cleared on
// every release path (pointerup/cancel/leave) since a stray held
// pointer that never fires "up" over the button would otherwise keep
// nudging forever.
let feedAmountRepeatTimeout: ReturnType<typeof setTimeout> | undefined
let feedAmountRepeatInterval: ReturnType<typeof setInterval> | undefined

function startFeedAmountRepeat(deltaMl: number) {
  adjustFeedAmount(deltaMl)
  feedAmountRepeatTimeout = setTimeout(() => {
    feedAmountRepeatInterval = setInterval(() => adjustFeedAmount(deltaMl), 90)
  }, 420)
}

function stopFeedAmountRepeat() {
  clearTimeout(feedAmountRepeatTimeout)
  clearInterval(feedAmountRepeatInterval)
}

onUnmounted(stopFeedAmountRepeat)

// null while creating a new feed; the id of the one being edited
// otherwise - same convention as editingMilestoneId.
const editingFeedId = ref<number | null>(null)

const feedTypeOptions = computed(() => [
  { value: 'biberon' as const, label: t('dashboard.feedForm.bottle') },
  { value: 'pecho' as const, label: t('dashboard.feedForm.breast') },
  { value: 'solido' as const, label: t('dashboard.feedForm.solid') },
])

const feedSideOptions = computed(() => [
  { value: 'izquierdo' as const, label: t('dashboard.feedForm.left') },
  { value: 'derecho' as const, label: t('dashboard.feedForm.right') },
  { value: 'ambos' as const, label: t('dashboard.feedForm.both') },
])

// `color` reused from `MILK_TYPE_DROPLET_FILL` (the same droplet shown
// next to a feed entry in the timeline) - this picker gets its own
// small droplet per option too, not just the text label, so a
// caregiver already knows what each choice will look like there.
const feedMilkTypeOptions = computed(() => [
  {
    value: 'calostro' as const,
    label: t('dashboard.feedForm.colostrum'),
    color: MILK_TYPE_DROPLET_FILL.calostro,
  },
  {
    value: 'leche' as const,
    label: t('dashboard.feedForm.milk'),
    color: MILK_TYPE_DROPLET_FILL.leche,
  },
])

// Mismo criterio que SegmentedControl.vue (que cubre type/side, justo
// encima en el formulario) - sin sonido/vibración si se vuelve a tocar la
// opción ya activa, ya que este selector no usa ese componente (lleva su
// propio gotita de color por opción, no solo texto).
function onSelectFeedMilkType(value: MilkType) {
  if (value !== feedMilkType.value) feedback.select()
  feedMilkType.value = value
}

// Minutos estándar para una toma al pecho - igual que el color de las
// heces del pañal, "Sin indicar" (null) es una opción más, no un estado
// de error: no todo el mundo cronometra cuánto dura cada toma. Se quitó el 5
// para que el selector se leyera de un vistazo y se ha vuelto a poner a
// petición expresa, con la condición de que el bloque no pase de dos líneas
// en una pantalla de 360 px (lo comprueba e2e/feed-duration-layout.spec.ts).
const feedDurationOptions = FEED_DURATION_OPTIONS

// The last option reads "45+", not "45" - a flat "45" implies an exact
// reading nobody actually took (nothing here times a feed to the
// minute), while "45+" is honest about being an open-ended top bucket,
// same reasoning Finalizar below relies on when it caps a long feed at
// this same option.
function feedDurationLabel(minutes: number): string {
  const isTopOption = minutes === feedDurationOptions[feedDurationOptions.length - 1]
  return isTopOption ? `${minutes}+ min` : `${minutes} min`
}

function onSelectFeedDuration(value: number | null) {
  if (value !== feedDurationMinutes.value) feedback.select()
  feedDurationMinutes.value = value
}

function openFeedEdit(feed: Feed) {
  editingFeedId.value = feed.id
  feedType.value = feed.type
  feedSide.value = feed.side ?? 'izquierdo'
  feedMilkType.value = feed.milk_type ?? 'leche'
  feedAmountMl.value = feed.amount_ml?.toString() ?? ''
  feedStartedAt.value = toLocalInputValue(feed.started_at)
  feedDurationMinutes.value = feed.ended_at
    ? Math.round((new Date(feed.ended_at).getTime() - new Date(feed.started_at).getTime()) / 60_000)
    : null
  activeSheet.value = 'feed'
}

// Minutos -> instante absoluto, recortado a "ahora mismo" si se pasa -
// la API rechaza cualquier ended_at futuro (antes de validar nada más),
// así que una toma recién empezada no podía llevar ninguna duración
// todavía: los 10/20/30/45 min elegidos siempre caían en el futuro hasta
// que pasara ese tiempo de verdad. En vez de obligar a esperar a que la
// toma termine para poder guardar la duración, se recorta al instante
// actual - sigue siendo mejor information que no poder indicar ninguna.
// `null` (no `undefined`) cuando no aplica - un payload que omite la
// clave del todo no limpia un ended_at ya guardado al editar (Laravel
// solo toca las columnas presentes en el array validado); uno explícito
// a null sí.
function feedEndedAtIso(startedAtIso: string): string | null {
  if (feedType.value !== 'pecho' || !feedDurationMinutes.value) return null

  const startedAtMs = new Date(startedAtIso).getTime()
  const endedAtMs = Math.min(startedAtMs + feedDurationMinutes.value * 60_000, Date.now())

  return endedAtMs > startedAtMs ? new Date(endedAtMs).toISOString() : null
}

async function onSubmitFeed() {
  savingFeed.value = true

  try {
    const startedAtIso = toUtcIso(feedStartedAt.value)
    const payload = {
      type: feedType.value,
      side: feedType.value === 'pecho' ? feedSide.value : undefined,
      milk_type: feedType.value === 'pecho' ? feedMilkType.value : undefined,
      amount_ml: feedType.value === 'biberon' ? Number(feedAmountMl.value) : undefined,
      started_at: startedAtIso,
      ended_at: feedEndedAtIso(startedAtIso),
    }

    if (editingFeedId.value) {
      const result = await babies.updateFeed(editingFeedId.value, payload)
      toast.show(result === 'queued' ? t('offline.queued') : t('dashboard.feedForm.toastUpdated'))
    } else {
      const result = await babies.createFeed(payload)
      toast.show(result === 'queued' ? t('offline.queued') : t('dashboard.feedForm.toastCreated'))
    }
    // Fire-and-forget: the prediction is a nice-to-have next to the
    // save that already succeeded (the timeline entry is there
    // regardless), so a failed refresh here shouldn't surface as a
    // save error - it'll just catch up on the next visit or poll.
    void babies.fetchFeedPrediction().catch(() => {})
    closeSheet()
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  } finally {
    savingFeed.value = false
  }
}

// "Finalizar" directamente en la tarjeta de la línea temporal, solo
// para la toma de pecho sin duración MÁS RECIENTE - no para cualquier
// toma sin indicar, que es su estado normal (opcional, a diferencia
// del sueño en curso, `ended_at === null` en una toma no significa
// "está pasando ahora mismo"). Mostrarlo en todas invitaría a pulsarlo
// sobre una toma de hace días, guardando una duración inventada con
// pinta de real; restringido a la última, el caso de uso encaja con la
// intención real ("se me olvidó indicar cuánto duró la que acabo de
// registrar"). Busca sobre `babies.timeline` (siempre "lo más reciente
// de todo"), no sobre la lista que se esté viendo en ese momento -
// sigue identificando la misma toma aunque se esté navegando un día
// distinto en "Ritmo".
const latestUnfinishedPechoFeedId = computed<number | null>(() => {
  const match = babies.timeline.find(
    (entry): entry is Extract<typeof entry, { type: 'feed' }> =>
      entry.type === 'feed' && entry.data.type === 'pecho' && !entry.data.ended_at,
  )
  return match?.data.id ?? null
})

function entryFeedCanFinish(entry: (typeof babies.timeline)[number]): boolean {
  return entry.type === 'feed' && entry.data.id === latestUnfinishedPechoFeedId.value
}

// Calcula el tiempo transcurrido desde `started_at` hasta el momento de
// pulsar: hasta 45 min se redondea hacia arriba a la franja más próxima, y
// por encima se guarda el tiempo real en vez de recortarlo a 45 (ver
// lib/feedDuration.ts).
const roundUpToFeedDurationOption = feedMinutesForElapsed

async function onFinishFeed(feed: Feed) {
  feedback.tap()

  // Toma creada sin conexión, todavía en cola: se cambia en la cola.
  if (feed.id < 0) {
    const startedMs = new Date(feed.started_at).getTime()
    const minutes = roundUpToFeedDurationOption(Math.max((Date.now() - startedMs) / 60_000, 0))
    babies.updateQueued(feed.id, {
      ended_at: new Date(Math.min(startedMs + minutes * 60_000, Date.now())).toISOString(),
    })
    toast.show(t('offline.queued'))
    return
  }

  const startedAtMs = new Date(feed.started_at).getTime()
  const elapsedMinutes = (Date.now() - startedAtMs) / 60_000
  const roundedMinutes = roundUpToFeedDurationOption(Math.max(elapsedMinutes, 0))
  // Recortado a "ahora mismo" igual que feedEndedAtIso() - redondear
  // hacia arriba puede empujar el fin más allá del instante real
  // (p.ej. 11 minutos transcurridos -> franja de 15), y la API rechaza
  // cualquier ended_at futuro.
  const endedAtMs = Math.min(startedAtMs + roundedMinutes * 60_000, Date.now())

  try {
    const result = await babies.updateFeed(feed.id, {
      type: feed.type,
      side: feed.side ?? undefined,
      milk_type: feed.milk_type ?? undefined,
      started_at: feed.started_at,
      ended_at: new Date(endedAtMs).toISOString(),
    })
    if (result === 'queued') {
      toast.show(t('offline.queued'))
      return
    }
    toast.show(t('dashboard.feedForm.toastUpdated'))
    void babies.fetchFeedPrediction().catch(() => {})
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  }
}

// --- Registro rápido: sueño ---

const sleepStartedAt = ref('')
// Siempre lleva un valor concreto, aunque el sueño siga en curso - la
// propia rueda (a diferencia del <input type="datetime-local"> nativo
// que sustituye) no tiene forma de representar "sin valor", así que
// necesita algo que mostrar en cuanto `sleepStillOngoing` se desactive,
// no solo cuando ya hay un fin real guardado.
const sleepEndedAt = ref('')
const sleepStillOngoing = ref(true)
const savingSleep = ref(false)
const editingSleepId = ref<number | null>(null)

function onToggleSleepStillOngoing() {
  feedback.tap()
  sleepStillOngoing.value = !sleepStillOngoing.value
}

function openSleepEdit(sleep: Sleep) {
  editingSleepId.value = sleep.id
  sleepStartedAt.value = toLocalInputValue(sleep.started_at)
  sleepStillOngoing.value = sleep.ended_at === null
  sleepEndedAt.value = sleep.ended_at ? toLocalInputValue(sleep.ended_at) : nowForInput()
  activeSheet.value = 'sleep'
}

// Botón "Finalizar" directamente en la tarjeta de un sueño en curso (ver
// la línea temporal más abajo) - a diferencia del de la toma de pecho,
// este SÍ guarda directamente, sin abrir el formulario a confirmar: un
// sueño solo lleva una fecha que fijar (el fin, a "ahora mismo"), no hay
// nada más que repasar antes de guardar como sí lo hay en una toma
// (lado, tipo de leche, duración...). Si se pulsó por error, la propia
// fila ya permite editarlo después como cualquier otra entrada.
async function onFinishSleep(sleep: Sleep) {
  feedback.tap()

  // Sueño creado sin conexión, todavía en cola: se cambia en la cola.
  if (sleep.id < 0) {
    babies.updateQueued(sleep.id, { ended_at: new Date().toISOString() })
    toast.show(t('offline.queued'))
    return
  }

  try {
    const result = await babies.updateSleep(sleep.id, {
      started_at: sleep.started_at,
      ended_at: new Date().toISOString(),
    })
    if (result === 'queued') {
      toast.show(t('offline.queued'))
      return
    }
    toast.show(t('dashboard.sleepForm.toastUpdated'))
    void babies.fetchSleepPrediction().catch(() => {})
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  }
}

async function onSubmitSleep() {
  savingSleep.value = true

  try {
    const payload = {
      started_at: toUtcIso(sleepStartedAt.value),
      ended_at: sleepStillOngoing.value ? null : toUtcIso(sleepEndedAt.value),
    }

    if (editingSleepId.value) {
      const result = await babies.updateSleep(editingSleepId.value, payload)
      toast.show(result === 'queued' ? t('offline.queued') : t('dashboard.sleepForm.toastUpdated'))
    } else {
      const result = await babies.createSleep(payload)
      toast.show(result === 'queued' ? t('offline.queued') : t('dashboard.sleepForm.toastCreated'))
    }
    // Fire-and-forget, same reasoning as onSubmitFeed's prediction
    // refresh: the save already succeeded, a failed refresh here
    // shouldn't surface as a save error.
    void babies.fetchSleepPrediction().catch(() => {})
    closeSheet()
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  } finally {
    savingSleep.value = false
  }
}

// --- Registro rápido: pañal ---

const diaperType = ref<DiaperType>('mojado')
const diaperResidueColor = ref<DiaperResidueColor | ''>('')
const diaperSize = ref<DiaperSize | ''>('')
const diaperChangedAt = ref('')
const savingDiaper = ref(false)
const editingDiaperId = ref<number | null>(null)

// Falls back to marrón (the single most common real color) when
// nothing is picked yet, so the "Sucio"/"Ambos" type buttons below -
// and the matching timeline entry, see entryPoopColor() - always show
// an actually-colored poop icon rather than a blank/neutral one, same
// "default rather than absent" reasoning as the milk droplet
// defaulting to leche.
const diaperPoopIconColor = computed(
  () => DIAPER_RESIDUE_COLOR_HEX[diaperResidueColor.value || 'marron'],
)

// Only meaningful once there's actually something to look at - hidden
// entirely for 'mojado' (the backend rejects it there too), same
// reasoning as feedSideOptions only showing for a breastfeed. Optional
// even then (not every caregiver wants to note it every time) - "Sin
// indicar" stays a text button (there's no color for "nothing"), but
// the four real options show as actual color swatches, not words: a
// caregiver recognizes a diaper by its color, not by reading "Marrón".
// Real, muted tones instead of pure CSS named colors (real meconium
// reads closer to near-black than to a flat "green" or "black" swatch
// would suggest) - deliberately not theme tokens, a color swatch means
// the same thing in light or dark mode. `DIAPER_RESIDUE_COLOR_HEX`
// (`lib/diaperResidueColor.ts`) is the single source for these hexes,
// shared with the small color dot next to a diaper entry in the
// timeline below.
const diaperResidueColorSwatches = computed(() => [
  {
    value: 'verde' as const,
    label: t('dashboard.diaperForm.green'),
    color: DIAPER_RESIDUE_COLOR_HEX.verde,
  },
  {
    value: 'amarillo' as const,
    label: t('dashboard.diaperForm.yellow'),
    color: DIAPER_RESIDUE_COLOR_HEX.amarillo,
  },
  {
    value: 'marron' as const,
    label: t('dashboard.diaperForm.brown'),
    color: DIAPER_RESIDUE_COLOR_HEX.marron,
  },
  {
    value: 'meconio' as const,
    label: t('dashboard.diaperForm.meconium'),
    color: DIAPER_RESIDUE_COLOR_HEX.meconio,
  },
])

// Mismo criterio que SegmentedControl.vue - sin sonido/vibración al
// re-tocar la opción ya activa. Ninguno de los dos selectores de abajo
// (tipo de pañal, color de las heces) usa ese componente: el de tipo
// lleva icono propio por opción y el de color, un swatch de color en vez
// de fondo plano - mismo motivo que ya tiene feedMilkType arriba.
function onSelectDiaperType(value: DiaperType) {
  if (value !== diaperType.value) feedback.select()
  diaperType.value = value
}

function onSelectDiaperResidueColor(value: DiaperResidueColor | '') {
  if (value !== diaperResidueColor.value) feedback.select()
  diaperResidueColor.value = value
}

// No ligada a una marca concreta - el estándar genérico que usa la
// mayoría de fabricantes en España, de "1" a "6+" (sin "RN", a petición
// expresa). Opcional, igual que el color de las heces: no todo el mundo
// quiere anotarla cada vez, y aplica igual a mojado/sucio/ambos (a
// diferencia del color, que solo tiene sentido con algo que mirar).
const DIAPER_SIZES: DiaperSize[] = ['0', '1', '2', '3', '4', '5', '6+']

function onSelectDiaperSize(value: DiaperSize | '') {
  if (value !== diaperSize.value) feedback.select()
  diaperSize.value = value
}

function openDiaperEdit(diaperChange: DiaperChange) {
  editingDiaperId.value = diaperChange.id
  diaperType.value = diaperChange.type
  diaperResidueColor.value = diaperChange.residue_color ?? ''
  diaperSize.value = diaperChange.size ?? ''
  diaperChangedAt.value = toLocalInputValue(diaperChange.changed_at)
  activeSheet.value = 'diaper'
}

async function onSubmitDiaper() {
  savingDiaper.value = true

  try {
    const payload = {
      changed_at: toUtcIso(diaperChangedAt.value),
      type: diaperType.value,
      residue_color: diaperType.value === 'mojado' ? null : diaperResidueColor.value || null,
      size: diaperSize.value || null,
    }

    if (editingDiaperId.value) {
      const result = await babies.updateDiaperChange(editingDiaperId.value, payload)
      toast.show(result === 'queued' ? t('offline.queued') : t('dashboard.diaperForm.toastUpdated'))
    } else {
      const result = await babies.createDiaperChange(payload)
      toast.show(result === 'queued' ? t('offline.queued') : t('dashboard.diaperForm.toastCreated'))
    }
    closeSheet()
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  } finally {
    savingDiaper.value = false
  }
}

// --- Registro rápido: temperatura ---

// Recalculado con `now` (se refresca con el sondeo de 5 s de la línea
// temporal) para que una medición salga sola de la ventana de 48 h.
const lastTemperatures = computed(() => recentTemperatures(babies.temperatures, now.value))
// --- Avisos suaves (lib/dailyAlerts.ts) ---

// Pañales de los últimos días + los de `timeline` (más frescos: traen
// lo que registra el otro cuidador gracias al sondeo de 5 s), sin
// duplicar por id.
const alertDiaperChanges = computed(() => {
  const byId = new Map<number, RecentDiaperChange>()
  for (const change of babies.recentDiaperChanges) byId.set(change.id, change)
  for (const entry of babies.timeline) {
    if (entry.type === 'diaper_change') byId.set(entry.data.id, entry.data)
  }
  return [...byId.values()]
})

const dailyAlerts = computed(() =>
  auth.user?.alerts_enabled === false
    ? []
    : computeDailyAlerts(alertDiaperChanges.value, babies.current?.birth_date, now.value),
)

// "Ocultar" vale para el resto del día, por bebé, en este dispositivo -
// conveniencia local, no un dato que deba compartirse. Envuelto en
// try/catch: el almacenamiento puede no estar disponible (modo privado).
const dismissedAlerts = ref<string[]>([])

function dismissedAlertsKey(): string | null {
  return babies.current ? `pequedex.dismissedAlerts.${babies.current.id}.${today.value}` : null
}

function loadDismissedAlerts() {
  const key = dismissedAlertsKey()
  try {
    dismissedAlerts.value = key ? JSON.parse(localStorage.getItem(key) ?? '[]') : []
  } catch {
    dismissedAlerts.value = []
  }
}

function onDismissAlert(alertKey: string) {
  feedback.tap()
  dismissedAlerts.value = [...dismissedAlerts.value, alertKey]
  const key = dismissedAlertsKey()
  try {
    if (key) localStorage.setItem(key, JSON.stringify(dismissedAlerts.value))
  } catch {
    // sin almacenamiento: se oculta solo hasta recargar
  }
}

const visibleAlerts = computed(() =>
  dailyAlerts.value.filter((alert) => !dismissedAlerts.value.includes(alert.key)),
)

watch(
  () => [babies.current?.id, today.value],
  () => loadDismissedAlerts(),
  { immediate: true },
)

// --- Vacunas y revisiones (lib/vaccinations.ts) ---
const upcomingVaccination = computed(() =>
  nextUpcoming(babies.vaccinations, babies.checkups, now.value),
)
const vaccinationsGiven = computed(() => babies.vaccinations.filter((v) => v.given_at).length)
const vaccinationsTotal = computed(
  () => babies.vaccinations.filter((v) => !v.optional || v.given_at).length,
)

const babyUnderThreeMonths = computed(() => isUnderThreeMonths(babies.current?.birth_date))

// String, no número: es lo que da el <input type="number">, y así un
// campo vacío se distingue de un 0.
const temperatureCelsius = ref('37.0')
const temperatureMethod = ref<TemperatureMethod | ''>('')
const temperatureMeasuredAt = ref('')
const savingTemperature = ref(false)
const editingTemperatureId = ref<number | null>(null)

const TEMPERATURE_METHODS: TemperatureMethod[] = ['axila', 'recto', 'oido', 'frente']

const temperatureMethodLabels = computed<Record<string, string>>(() => ({
  axila: t('dashboard.temperatureForm.methods.axila'),
  recto: t('dashboard.temperatureForm.methods.recto'),
  oido: t('dashboard.temperatureForm.methods.oido'),
  frente: t('dashboard.temperatureForm.methods.frente'),
}))

// Mismo stepper de ±0,1 que el de ml de las tomas, sin salirse del rango
// que acepta el backend (34-43 °C).
function adjustTemperature(delta: number) {
  const current = Number(temperatureCelsius.value) || 37
  const next = Math.min(43, Math.max(34, Math.round((current + delta) * 10) / 10))
  temperatureCelsius.value = next.toFixed(1)
}

function onSelectTemperatureMethod(value: TemperatureMethod | '') {
  if (value !== temperatureMethod.value) feedback.select()
  temperatureMethod.value = value
}

function openTemperatureEdit(temperature: Temperature) {
  editingTemperatureId.value = temperature.id
  temperatureCelsius.value = temperature.celsius.toFixed(1)
  temperatureMethod.value = temperature.method ?? ''
  temperatureMeasuredAt.value = toLocalInputValue(temperature.measured_at)
  activeSheet.value = 'temperature'
}

async function onSubmitTemperature() {
  savingTemperature.value = true

  try {
    const payload = {
      measured_at: toUtcIso(temperatureMeasuredAt.value),
      celsius: Number(temperatureCelsius.value),
      method: temperatureMethod.value || null,
    }

    if (editingTemperatureId.value) {
      const result = await babies.updateTemperature(editingTemperatureId.value, payload)
      toast.show(
        result === 'queued' ? t('offline.queued') : t('dashboard.temperatureForm.toastUpdated'),
      )
    } else {
      const result = await babies.createTemperature(payload)
      toast.show(
        result === 'queued' ? t('offline.queued') : t('dashboard.temperatureForm.toastCreated'),
      )
    }
    closeSheet()
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  } finally {
    savingTemperature.value = false
  }
}

// Backend values (izquierdo/derecho/ambos, mojado/sucio/ambos) stay in
// Spanish regardless of UI language - they're internal enum values, not
// display text - so the timeline translates them for display here.
const sideLabels = computed<Record<string, string>>(() => ({
  izquierdo: t('dashboard.feedForm.left'),
  derecho: t('dashboard.feedForm.right'),
  ambos: t('dashboard.feedForm.both'),
}))

const diaperTypeLabels = computed<Record<string, string>>(() => ({
  mojado: t('dashboard.diaperForm.wet'),
  sucio: t('dashboard.diaperForm.dirty'),
  ambos: t('dashboard.diaperForm.both'),
}))

// Envoltorios finos sobre las funciones puras de lib/timelineEntry.ts -
// cierran sobre `t`/las etiquetas/el idioma de este componente para que
// la plantilla siga llamándolas con un único argumento, igual que
// antes de extraerlas.
function entryTitleFor(entry: TimelineEntry): string {
  return entryTitle(
    entry,
    t,
    (side) => sideLabels.value[side ?? ''] ?? side ?? '',
    (type) => diaperTypeLabels.value[type] ?? type,
    (celsius, method) =>
      method
        ? `${formatCelsius(celsius, dateLocale.value)} (${temperatureMethodLabels.value[method] ?? method})`
        : formatCelsius(celsius, dateLocale.value),
  )
}

function entryDiaperSizeLabelFor(entry: TimelineEntry): string | undefined {
  return entryDiaperSizeLabel(entry, t)
}

function formatTimeFor(at: string): string {
  return formatTime(at, dateLocale.value)
}

function entryEndTimeFor(entry: TimelineEntry): string | undefined {
  return entryEndTime(entry, dateLocale.value)
}

async function onDeleteEntry(entry: (typeof babies.timeline)[number]) {
  const key = entry.type === 'diaper_change' ? 'diaper' : entry.type

  // Todavía en la cola sin conexión: se quita de ella (y del servidor, si ya se
  // estaba enviando).
  if (entry.pending) {
    babies.deleteQueued(entry.pending)
    toast.show(t(`dashboard.toastRemoved.${key}`))
    return
  }

  try {
    if (entry.type === 'feed') {
      await babies.deleteFeed(entry.data.id)
      void babies.fetchFeedPrediction().catch(() => {})
    } else if (entry.type === 'sleep') {
      await babies.deleteSleep(entry.data.id)
      void babies.fetchSleepPrediction().catch(() => {})
    } else if (entry.type === 'temperature') {
      await babies.deleteTemperature(entry.data.id)
    } else {
      await babies.deleteDiaperChange(entry.data.id)
    }
    toast.show(t(`dashboard.toastRemoved.${key}`))
  } catch {
    toast.show(t(`dashboard.removeError.${key}`), 'error')
  }
}

function onOpenEntry(entry: (typeof babies.timeline)[number]) {
  // Sin id real todavía: no se puede editar hasta que se envíe.
  if (entry.pending) {
    toast.show(t('offline.pendingNoEdit'))
    return
  }
  if (entry.type === 'feed') {
    openFeedEdit(entry.data)
  } else if (entry.type === 'sleep') {
    openSleepEdit(entry.data)
  } else if (entry.type === 'temperature') {
    openTemperatureEdit(entry.data)
  } else {
    openDiaperEdit(entry.data)
  }
}

async function onDeleteGrowthMeasurement(id: number) {
  try {
    await babies.deleteGrowthMeasurement(id)
    toast.show(t('dashboard.toastRemoved.growth'))
  } catch {
    toast.show(t('dashboard.removeError.growth'), 'error')
  }
}

async function onDeleteMilestone(id: number) {
  try {
    await babies.deleteMilestone(id)
    toast.show(t('dashboard.toastRemoved.milestone'))
  } catch {
    toast.show(t('dashboard.removeError.milestone'), 'error')
  }
}

// --- Detalle de un hito: visor a pantalla completa estilo "stories", no
// la hoja de "+ Hito" (esa es solo el formulario). Se guarda el id, no el
// objeto, para que sobreviva a un refetch de la lista (tras dar/quitar un
// "me encanta", por ejemplo) - si el id ya no existe (se borró desde el
// otro cuidador), el computed da undefined y el visor se cierra solo. ---

const viewingMilestoneId = ref<number | null>(null)

const viewingMilestoneIndex = computed(() =>
  viewingMilestoneId.value === null
    ? -1
    : babies.milestones.findIndex((m) => m.id === viewingMilestoneId.value),
)

const viewingMilestone = computed(() =>
  viewingMilestoneIndex.value === -1 ? null : babies.milestones[viewingMilestoneIndex.value],
)

const isLikedByMe = computed(
  () => viewingMilestone.value?.liked_by.some((u) => u.id === auth.user?.id) ?? false,
)

function closeMilestoneDetail() {
  viewingMilestoneId.value = null
}

function goToPrevMilestone() {
  const index = viewingMilestoneIndex.value
  const prev = index > 0 ? babies.milestones[index - 1] : undefined
  if (prev) viewingMilestoneId.value = prev.id
}

function goToNextMilestone() {
  const index = viewingMilestoneIndex.value
  const next = index !== -1 ? babies.milestones[index + 1] : undefined
  if (next) viewingMilestoneId.value = next.id
}

async function onDeleteViewingMilestone() {
  if (!viewingMilestone.value) return

  const id = viewingMilestone.value.id
  closeMilestoneDetail()
  await onDeleteMilestone(id)
}

async function onToggleMilestoneLike() {
  if (!viewingMilestone.value) return

  try {
    await babies.toggleMilestoneLike(viewingMilestone.value.id)
  } catch {
    toast.show(t('dashboard.milestones.likeError'), 'error')
  }
}

const inviteCode = computed(() => babies.current?.invite_code ?? '')

// Colapsado siempre al entrar - solo hace falta una vez, al vincular al
// otro cuidador, y ocupar espacio fijo en cada visita (que es constante,
// para el registro rápido) no compensa. No se recuerda entre visitas.
const inviteCodeExpanded = ref(false)

// --- Datos del bebé: sexo y fecha de nacimiento, necesarios para los
// percentiles de crecimiento OMS. Ambos opcionales - si faltan, el
// backend simplemente no calcula percentiles. ---

const babySex = ref<BabySex | ''>('')
const babyBirthDate = ref('')
const savingBabySettings = ref(false)
const confirmingLeave = ref(false)
const leaving = ref(false)
const leaveError = ref<string | null>(null)
// Solo entonces se ofrece borrar el bebé: no por un fallo de conexión al salir.
const isSoleCaregiver = ref(false)
const deletingBaby = ref(false)
const deleteBabyError = ref<string | null>(null)

// --- Recordatorio de vitamina D: activación/edición de la pauta y
// corrección retroactiva de los últimos días, dentro de la misma hoja
// de ajustes del bebé. ---

const vitaminDEnabled = ref(false)
const vitaminDStartDate = ref('')
const vitaminDEndDate = ref('')
const vaccinationsEnabled = ref(false)
const babyRegion = ref<Region | ''>('')
const savingVitaminDDoseDate = ref<string | null>(null)

async function onToggleVitaminDDose(date: string, given: boolean) {
  savingVitaminDDoseDate.value = date
  try {
    await babies.upsertVitaminDDose(date, given)
  } catch {
    toast.show(t('dashboard.babySettings.vitaminD.saveError'), 'error')
  } finally {
    savingVitaminDDoseDate.value = null
  }
}

const vitaminDRecentDosesByDate = computed(() => {
  const byDate = new Map(babies.vitaminDRecentDoses.map((d) => [d.date, d.given]))
  const startDate = babies.vitaminDSchedule?.start_date ?? todayDateOnlyString()
  const days: { date: string; given: boolean | null }[] = []
  // At most 14 days back, but never further than start_date - a pauta
  // active for less than 14 days shouldn't list days before it began
  // (marking one would fail validation anyway, and it read as an
  // unbounded list with no visible stopping point).
  for (let i = 0; i < VITAMIN_D_RECENT_DAYS; i++) {
    const date = addDays(todayDateOnlyString(), -i)
    if (date < startDate) break
    days.push({ date, given: byDate.get(date) ?? null })
  }
  return days
})

// "YYYY-MM-DD" (clave interna, formato SQL) -> "DD/MM/AAAA" - formato
// fijo con el que un cuidador reconoce una fecha a simple vista en
// español, no una repetida de la clave interna; distinto a propósito
// de `dateLocale`/`toLocaleDateString()` (que siguen el idioma elegido
// en vez de este formato concreto siempre con barras).
function formatDoseDate(dateOnly: string): string {
  const [year, month, day] = dateOnly.split('-')
  return `${day}/${month}/${year}`
}

const babySexOptions = computed(() => [
  { value: '' as const, label: t('dashboard.babySettings.sexUnknown') },
  { value: 'nino' as const, label: t('dashboard.babySettings.sexBoy') },
  { value: 'nina' as const, label: t('dashboard.babySettings.sexGirl') },
])

// --- Cabecera "Hoy con {nombre}": edad en días/semanas si ya ha nacido,
// cuenta atrás a la fecha prevista si no, o solo el nombre si no hay
// ninguna de las dos fechas todavía (ambas son opcionales al crear el
// bebé). Días para un recién nacido (lo que de verdad importa las dos
// primeras semanas), semanas después - mismo umbral que usan las apps
// de seguimiento reales. ---

// `now` (se refresca con el sondeo) y no `new Date()` suelto: si no, el cálculo se queda en
// la edad de ayer cuando la app sigue abierta pasada la medianoche.
const babyAgeInfo = computed(() =>
  getBabyAge(babies.current?.birth_date ?? null, babies.current?.due_date ?? null, now.value),
)

// Covers both "no birth_date at all" and "birth_date set but still in
// the future" (a date picked ahead of time, or a due date entered into
// the wrong field) - either way there's no baby to track feeds/sleep/
// diapers/growth/milestones for yet, so everything below the
// contractions link card stays hidden until this is true.
const isBorn = computed(() => babyAgeInfo.value.type === 'born')

const heroEyebrow = computed(() =>
  babies.current?.name
    ? t('dashboard.hero.eyebrow', { name: babies.current.name })
    : t('dashboard.hero.eyebrowGeneric'),
)

interface HeroHeadline {
  value: number | null
  unit: string | null
  special: string | null
  /** "y 3 días" tras las semanas: la edad completa, como la cuenta el pediatra
   * en los primeros meses ("5 semanas y 3 días"), no redondeada a la semana. */
  extra?: string | null
}

const heroHeadline = computed<HeroHeadline>(() => {
  const info = babyAgeInfo.value

  if (info.type === 'born') {
    if (info.underOneMonth) {
      return { value: info.days, unit: t('dashboard.hero.ageDaysUnit', info.days), special: null }
    }
    // Desde el segundo mes: "2 meses", "2 meses y medio". Con semanas, "10 semanas y 4 días"
    // hacía creer que ya tenía 2 meses cuando con 8 semanas aún no los tiene.
    if (info.months >= 2) {
      return {
        value: info.months,
        unit: t('dashboard.hero.ageMonthsUnit', info.months),
        special: null,
        extra: info.halfMonth ? t('dashboard.hero.ageHalfMonth') : null,
      }
    }
    const extraDays = info.days % 7
    return {
      value: info.weeks,
      unit: t('dashboard.hero.ageWeeksUnit', info.weeks),
      special: null,
      extra:
        extraDays > 0 ? t('dashboard.hero.ageExtraDays', { count: extraDays }, extraDays) : null,
    }
  }

  if (info.type === 'expecting') {
    return info.daysUntilDue === 0
      ? { value: null, unit: null, special: t('dashboard.hero.countdownToday') }
      : {
          value: info.daysUntilDue,
          unit: t('dashboard.hero.ageDaysUnit', info.daysUntilDue),
          special: null,
        }
  }

  return { value: null, unit: null, special: null }
})

// "7 de septiembre de 2026" instead of "7/9/2026" - the one date on the
// card meant to be read as a headline, not scanned as a data table.
const heroDateFormat: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
}

const heroDateLabel = computed(() => {
  if (babyAgeInfo.value.type === 'born' && babies.current?.birth_date) {
    const date = parseDateOnly(babies.current.birth_date).toLocaleDateString(
      dateLocale.value,
      heroDateFormat,
    )
    return t('dashboard.hero.bornOn', { date })
  }

  if (babyAgeInfo.value.type === 'expecting' && babies.current?.due_date) {
    const date = parseDateOnly(babies.current.due_date).toLocaleDateString(
      dateLocale.value,
      heroDateFormat,
    )
    return t('dashboard.hero.dueOn', { date })
  }

  return null
})

const heroSexLabel = computed(() => {
  if (babies.current?.sex === 'nino') return t('dashboard.hero.sexBoy')
  if (babies.current?.sex === 'nina') return t('dashboard.hero.sexGirl')
  return null
})

const babySettingsButtonLabel = computed(() => {
  if (!babies.current) return t('dashboard.babySettingsButton')

  const parts: string[] = []

  if (babies.current.sex === 'nino') parts.push(t('dashboard.babySettings.sexBoy'))
  if (babies.current.sex === 'nina') parts.push(t('dashboard.babySettings.sexGirl'))
  if (babies.current.birth_date) {
    parts.push(parseDateOnly(babies.current.birth_date).toLocaleDateString(dateLocale.value))
  }

  return parts.length > 0 ? parts.join(' · ') : t('dashboard.babySettingsButton')
})

// Retints the brand accent (see base.css) as soon as a sex is picked in
// the segmented control - not just after "Guardar" - by reading the
// live form value while the settings sheet is open, falling back to the
// saved value the rest of the time. "combo" blends both sex themes for
// when no sex is set (or, in jest, for twins of both sexes).
const themeSex = computed<'nino' | 'nina' | 'combo' | null>(() => {
  if (activeSheet.value === 'settings') {
    return babySex.value === 'nino' || babySex.value === 'nina' ? babySex.value : 'combo'
  }

  if (!babies.current) return null

  return babies.current.sex === 'nino' || babies.current.sex === 'nina'
    ? babies.current.sex
    : 'combo'
})

watch(
  themeSex,
  (sex) => {
    if (sex) {
      document.documentElement.setAttribute('data-sex', sex)
    } else {
      document.documentElement.removeAttribute('data-sex')
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  document.documentElement.removeAttribute('data-sex')
})

async function onSaveBabySettings() {
  savingBabySettings.value = true

  try {
    const saves = [
      babies.updateBaby({
        sex: babySex.value || null,
        birth_date: babyBirthDate.value || null,
      }),
    ]
    // Only upserts a schedule row when there's actually one to create or
    // update - saving this form while vitaminDEnabled has always been
    // false (a baby that never had the reminder turned on) would
    // otherwise create a dormant baby_vitamin_d_schedules row, making
    // Estadisticas' "hasSchedule" check (presence of the row, not
    // `enabled`) show a "Vitamina D" section the caregiver never asked
    // for.
    if (vitaminDEnabled.value || babies.vitaminDSchedule) {
      saves.push(
        babies.upsertVitaminDSchedule({
          enabled: vitaminDEnabled.value,
          start_date: vitaminDStartDate.value,
          end_date: vitaminDEndDate.value,
        }),
      )
    }

    await Promise.all(saves)
    // Después de guardar la fecha de nacimiento (de ella salen las fechas
    // previstas), y solo si hay algo que cambiar.
    const nextRegion = babyRegion.value || null
    if (
      vaccinationsEnabled.value !== (babies.current?.vaccinations_enabled ?? false) ||
      nextRegion !== (babies.current?.region ?? null)
    ) {
      await babies.updateVaccinationSettings({
        vaccinations_enabled: vaccinationsEnabled.value,
        region: nextRegion,
      })
    }
    closeSheet()
    toast.show(t('dashboard.babySettings.toastSaved'))
  } catch (error) {
    toast.show(requestErrorMessage(error, t('dashboard.saveError')), 'error')
  } finally {
    savingBabySettings.value = false
  }
}

async function onLeaveBaby() {
  leaving.value = true
  leaveError.value = null
  isSoleCaregiver.value = false

  try {
    await babies.leave()
    closeSheet()
    confirmingLeave.value = false
    toast.show(t('dashboard.babySettings.toastLeft'))
    if (babies.current) void loadCurrentBaby()
  } catch (error) {
    // 422: es la única persona que lo cuida. La plantilla ofrece entonces, justo debajo
    // del error, borrar el bebé (onDeleteBaby) como salida.
    isSoleCaregiver.value = (error as { response?: { status?: number } }).response?.status === 422
    leaveError.value = isSoleCaregiver.value
      ? t('dashboard.babySettings.leaveError')
      : requestErrorMessage(error, t('dashboard.saveError'))
  } finally {
    leaving.value = false
  }
}

function cancelLeaveBaby() {
  feedback.cancel()
  confirmingLeave.value = false
  leaveError.value = null
  deleteBabyError.value = null
}

// Only reachable once onLeaveBaby has already failed with "sole
// caregiver" above - a caregiver who shares this baby with someone
// else uses leave() instead, which keeps the baby (and its data) for
// the rest of them.
async function onDeleteBaby() {
  deletingBaby.value = true
  deleteBabyError.value = null

  try {
    await babies.remove()
    closeSheet()
    confirmingLeave.value = false
    toast.show(t('dashboard.babySettings.toastDeleted'))
    if (babies.current) void loadCurrentBaby()
  } catch (error) {
    deleteBabyError.value = requestErrorMessage(error, t('dashboard.babySettings.deleteBabyError'))
  } finally {
    deletingBaby.value = false
  }
}

async function onRegenerateInviteCode() {
  try {
    await babies.regenerateInviteCode()
    toast.show(t('dashboard.toastInviteRegenerated'))
  } catch {
    toast.show(t('dashboard.inviteCodeError'), 'error')
  }
}

// --- Crecimiento: peso / talla / perímetro craneal, con percentil OMS
// calculado por el backend cuando el bebé tiene sexo y fecha de
// nacimiento. ---

const growthMeasuredAt = ref('')
const growthWeightKg = ref('')
const growthHeightCm = ref('')
const growthHeadCircumferenceCm = ref('')
const savingGrowth = ref(false)
const growthError = ref<string | null>(null)
const editingGrowthId = ref<number | null>(null)

function openGrowthEdit(measurement: GrowthMeasurement) {
  editingGrowthId.value = measurement.id
  growthMeasuredAt.value = measurement.measured_at.slice(0, 10)
  growthWeightKg.value = measurement.weight_grams
    ? (measurement.weight_grams / 1000).toString()
    : ''
  growthHeightCm.value = measurement.height_cm?.toString() ?? ''
  growthHeadCircumferenceCm.value = measurement.head_circumference_cm?.toString() ?? ''
  growthError.value = null
  activeSheet.value = 'growth'
}

async function onSubmitGrowth() {
  savingGrowth.value = true
  growthError.value = null

  try {
    // null y no undefined: al editar, un campo borrado tiene que llegar vacío al servidor
    // (undefined no viaja, y se quedaba el valor de antes).
    const payload = {
      measured_at: growthMeasuredAt.value,
      weight_grams: growthWeightKg.value ? Math.round(Number(growthWeightKg.value) * 1000) : null,
      height_cm: growthHeightCm.value ? Number(growthHeightCm.value) : null,
      head_circumference_cm: growthHeadCircumferenceCm.value
        ? Number(growthHeadCircumferenceCm.value)
        : null,
    }

    if (editingGrowthId.value) {
      await babies.updateGrowthMeasurement(editingGrowthId.value, payload)
      toast.show(t('dashboard.growthForm.toastUpdated'))
    } else {
      await babies.createGrowthMeasurement(payload)
      toast.show(t('dashboard.growthForm.toastCreated'))
    }
    closeSheet()
  } catch (error) {
    growthError.value = requestErrorMessage(error, t('dashboard.growthForm.error'))
  } finally {
    savingGrowth.value = false
  }
}

function formatPercentile(value: number | null): string {
  return value === null
    ? t('dashboard.growth.noPercentile')
    : t('dashboard.growth.percentile', { value })
}

function growthTitle(measurement: (typeof babies.growthMeasurements)[number]): string {
  const parts: string[] = []

  if (measurement.weight_grams) {
    const weightKg = parseFloat((measurement.weight_grams / 1000).toFixed(2))
    parts.push(`${weightKg} kg (${formatPercentile(measurement.weight_percentile)})`)
  }
  if (measurement.height_cm) {
    parts.push(`${measurement.height_cm} cm (${formatPercentile(measurement.height_percentile)})`)
  }
  if (measurement.head_circumference_cm) {
    parts.push(
      `${t('dashboard.growth.headCircumferenceShort')} ${measurement.head_circumference_cm} cm (${formatPercentile(measurement.head_circumference_percentile)})`,
    )
  }

  return parts.join(' · ')
}

// --- Hitos con foto ---

const milestoneAchievedAt = ref('')
const milestoneCategory = ref<MilestoneCategory | null>(null)
const milestoneTitle = ref('')
const milestoneDescription = ref('')
const milestonePhoto = ref<File | null>(null)
const savingMilestone = ref(false)

// null while creating a new milestone; the id of the one being edited
// otherwise. openSheet('milestone') always resets this to null, so
// opening "+ Hito" fresh from the action bar never stays stuck in edit
// mode from a previous edit.
const editingMilestoneId = ref<number | null>(null)
const milestoneExistingPhotoUrl = ref<string | null>(null)
const milestoneRemovePhoto = ref(false)

// Tracks the last title we auto-filled from a category pick, so picking a
// category suggests a title without ever overwriting one the user already
// typed themselves - only replace the field while it still holds our own
// last suggestion (or is empty).
const lastSuggestedTitle = ref('')

const milestoneDescriptionPrompt = computed(() =>
  t(`dashboard.milestoneForm.categoryPrompts.${milestoneCategory.value ?? 'otro'}`),
)

function selectMilestoneCategory(category: MilestoneCategory) {
  // A diferencia de los selectores de arriba, aquí tocar la opción ya
  // activa SÍ es un cambio real (la deselecciona) - no hay un valor
  // "repetido" que silenciar, suena siempre.
  feedback.select()
  milestoneCategory.value = milestoneCategory.value === category ? null : category

  if (milestoneTitle.value !== '' && milestoneTitle.value !== lastSuggestedTitle.value) {
    return
  }

  const suggestion =
    milestoneCategory.value && milestoneCategory.value !== 'otro'
      ? t(`dashboard.milestoneForm.categoryTitles.${milestoneCategory.value}`)
      : ''
  milestoneTitle.value = suggestion
  lastSuggestedTitle.value = suggestion
}

function onMilestonePhotoChange(event: Event) {
  const input = event.target as HTMLInputElement
  milestonePhoto.value = input.files?.[0] ?? null
  if (milestonePhoto.value) {
    milestoneRemovePhoto.value = false
  }
}

function openMilestoneEdit(milestone: (typeof babies.milestones)[number]) {
  editingMilestoneId.value = milestone.id
  milestoneAchievedAt.value = milestone.achieved_at
  milestoneCategory.value = milestone.category
  milestoneTitle.value = milestone.title
  lastSuggestedTitle.value = ''
  milestoneDescription.value = milestone.description ?? ''
  milestonePhoto.value = null
  milestoneExistingPhotoUrl.value = milestone.photo_url
  milestoneRemovePhoto.value = false
  viewingMilestoneId.value = null
  activeSheet.value = 'milestone'
}

async function onSubmitMilestone() {
  savingMilestone.value = true

  try {
    const photo = milestonePhoto.value && (await shrinkPhoto(milestonePhoto.value))
    if (editingMilestoneId.value) {
      await babies.updateMilestone(editingMilestoneId.value, {
        achieved_at: milestoneAchievedAt.value,
        category: milestoneCategory.value,
        title: milestoneTitle.value,
        description: milestoneDescription.value || undefined,
        photo,
        removePhoto: milestoneRemovePhoto.value,
      })
      toast.show(t('dashboard.milestoneForm.toastUpdated'))
    } else {
      await babies.createMilestone({
        achieved_at: milestoneAchievedAt.value,
        category: milestoneCategory.value,
        title: milestoneTitle.value,
        description: milestoneDescription.value || undefined,
        photo,
      })
      toast.show(t('dashboard.milestoneForm.toastCreated'))
    }
    closeSheet()
  } catch (error) {
    toast.show(saveErrorMessage(error), 'error')
  } finally {
    savingMilestone.value = false
  }
}

// --- Predicción de patrones de sueño ---

// Ventana de sueño orientativa para la edad (lib/sleepReference.ts) -
// complementa la predicción, que sale del propio historial del bebé.
const ageMonths = computed(() => ageInMonths(babies.current?.birth_date, predictionNow.value))
const wakeWindowRef = computed(() => wakeWindowReference(ageMonths.value))
const awakeFrom = computed(() => awakeSince(babies.timeline))

// "Despierto desde hace 1h 05min · a su edad suele aguantar 1h–2h".
const sleepWakeHint = computed(() => {
  if (!wakeWindowRef.value || !awakeFrom.value) return null
  const awakeMinutes = (predictionNow.value.getTime() - awakeFrom.value.getTime()) / 60_000
  if (awakeMinutes < 0) return null
  return t('dashboard.sleepPrediction.awakeHint', {
    awake: formatMinutesShort(awakeMinutes),
    range: formatWakeRange(wakeWindowRef.value),
  })
})

// "Suele ser entre las 14:10 y las 15:20." - el rango habitual del
// servidor (percentil 20-80 de lo reciente), o '' si hay pocos datos. Una
// hora puntual aparenta más precisión de la que hay: en un backtest con
// datos reales, la mitad de las veces el resultado cae fuera de ±30 min.
function usualRangeText(
  range: { from: string; to: string } | null | undefined,
  key: 'dashboard.sleepPrediction.usualRange' | 'dashboard.feedPrediction.usualRange',
): string {
  const times = formatPredictionRange(range, dateLocale.value)
  return times ? ` ${t(key, times)}` : ''
}

const sleepPredictionLabel = computed(() => {
  const prediction = babies.sleepPrediction

  // El servidor ya predice con pocos datos si sabe la edad
  // (based_on: age_reference) - se muestra antes que el aviso de
  // "faltan siestas".
  if (prediction?.prediction) {
    const at = formatPredictionAt(prediction.prediction.at, dateLocale.value)

    // Vencida (la hora y su rango habitual ya pasaron y nada nuevo se ha
    // registrado): el servidor no la recalcula sola, así que se dice tal cual
    // en vez de enseñar "13/10, 23:35" a la 01:47 como si aún fuera a llegar.
    // La pista de "despierto desde hace..." de debajo sigue dando el contexto.
    if (isPredictionOverdue(prediction.prediction, predictionNow.value)) {
      return t(
        prediction.prediction.type === 'wake_up'
          ? 'dashboard.sleepPrediction.wakeUpOverdue'
          : 'dashboard.sleepPrediction.nextSleepOverdue',
        { at },
      )
    }

    const range = usualRangeText(
      prediction.prediction.range,
      'dashboard.sleepPrediction.usualRange',
    )
    if (prediction.prediction.type === 'wake_up') {
      return t('dashboard.sleepPrediction.wakeUp', { at }) + range
    }
    const label = t('dashboard.sleepPrediction.nextSleep', { at })
    if (prediction.prediction.based_on === 'age_reference') {
      return `${label} ${t('dashboard.sleepPrediction.basedOnAge')}`
    }
    if (prediction.prediction.based_on === 'wake_window_by_number' && prediction.window_number) {
      return `${label} ${t('dashboard.sleepPrediction.basedOnNumber', { n: prediction.window_number })}${range}`
    }
    return label + range
  }

  if (!prediction || !prediction.has_enough_data) {
    // Sin historial suficiente para predecir: una franja orientativa
    // por edad, si está despierto y hay referencia.
    if (wakeWindowRef.value && awakeFrom.value) {
      const time = (offsetMin: number) =>
        new Date(awakeFrom.value!.getTime() + offsetMin * 60_000).toLocaleTimeString(
          dateLocale.value,
          { hour: '2-digit', minute: '2-digit' },
        )
      return t('dashboard.sleepPrediction.ageBased', {
        from: time(wakeWindowRef.value.min),
        to: time(wakeWindowRef.value.max),
      })
    }
    return t('dashboard.sleepPrediction.insufficientData', {
      sample: prediction?.sample_size ?? 0,
      minimum: prediction?.minimum_sample_size ?? 3,
    })
  }

  return t('dashboard.sleepPrediction.noPattern')
})

// --- Predicción de patrones de toma ---

const feedPredictionLabel = computed(() => {
  const prediction = babies.feedPrediction

  if (!prediction || !prediction.has_enough_data) {
    return t('dashboard.feedPrediction.insufficientData', {
      sample: prediction?.sample_size ?? 0,
      minimum: prediction?.minimum_sample_size ?? 3,
    })
  }

  if (!prediction.prediction) {
    return t('dashboard.feedPrediction.noPattern')
  }

  const at = formatPredictionAt(prediction.prediction.at, dateLocale.value)

  // Igual que en sueño: una toma estimada que ya venció no se enseña como futura.
  if (isPredictionOverdue(prediction.prediction, predictionNow.value)) {
    return t('dashboard.feedPrediction.nextFeedOverdue', { at })
  }

  return (
    t('dashboard.feedPrediction.nextFeed', { at }) +
    usualRangeText(prediction.prediction.range, 'dashboard.feedPrediction.usualRange')
  )
})

// A predicted time that's already arrived (or passed) reads the same as
// one still hours away today - a gentle pulse on the card once `now`
// catches up to `prediction.at` turns it into an actual cue instead of
// just another line of text. `predictionNow` only needs to be "close
// enough", not per-second accurate, so it ticks far more slowly than
// ContractionsView.vue's own live clock.
const predictionNow = ref(new Date())
let predictionNowTimer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  predictionNowTimer = setInterval(() => {
    predictionNow.value = new Date()
  }, 30_000)
})

onUnmounted(() => {
  clearInterval(predictionNowTimer)
})

const feedPredictionDue = computed(() => {
  const at = babies.feedPrediction?.prediction?.at
  return at !== undefined && new Date(at).getTime() <= predictionNow.value.getTime()
})

const sleepPredictionDue = computed(() => {
  const at = babies.sleepPrediction?.prediction?.at
  return at !== undefined && new Date(at).getTime() <= predictionNow.value.getTime()
})
</script>

<template>
  <!-- Single wrapping element so this component always has exactly one
  root DOM node, regardless of which branch below is active. Without it,
  the "baby exists" branch renders <main> + <ActionBar> + every
  <BottomSheet> + <MilestoneStoryViewer> as top-level siblings (a
  Fragment).

  `flex flex-1 flex-col` (not `display: contents`) keeps a real box that
  passes the outer app shell's own `flex flex-1` sizing through to
  whichever single child branch below is actually rendered (each already
  carries its own `flex-1 flex-col`). -->
  <div class="flex flex-1 flex-col">
    <div
      v-if="loading"
      class="flex flex-1 flex-col items-center justify-center gap-4 text-text-muted"
    >
      <AppMark full wiggle-toes beat-heart :size="72" />
      {{ t('common.loading') }}
    </div>

    <div
      v-else-if="loadError"
      class="flex flex-1 flex-col items-center justify-center gap-4 text-center"
    >
      <p role="alert" class="text-sm font-medium text-danger">{{ t('common.loadError') }}</p>
      <button type="button" class="btn-primary" @click="initDashboard">
        {{ t('common.retry') }}
      </button>
    </div>

    <template v-else>
      <main v-if="!babies.current" class="flex flex-1 flex-col gap-6 px-4 py-6">
        <section class="card flex flex-1 flex-col p-5">
          <BabyOnboardingWizard :date-locale="dateLocale" @created="onBabyWizardCreated" />
        </section>

        <section class="card flex flex-col gap-4 p-5">
          <h2 class="font-display text-lg font-bold">{{ t('dashboard.onboarding.joinTitle') }}</h2>
          <form class="flex flex-col gap-4" @submit.prevent="onJoinBaby">
            <div>
              <label for="invite-code" class="field-label">{{
                t('dashboard.onboarding.inviteCode')
              }}</label>
              <input
                id="invite-code"
                v-model="inviteCodeInput"
                type="text"
                required
                class="field-input uppercase tracking-widest"
              />
            </div>
            <p v-if="joinError" role="alert" class="text-sm font-medium text-danger">
              {{ joinError }}
            </p>
            <button v-press type="submit" :disabled="joiningBaby" class="btn-primary">
              {{ t('dashboard.onboarding.join') }}
            </button>
          </form>
        </section>
      </main>

      <template v-else>
        <main class="flex flex-1 flex-col gap-6 px-4 py-5 pb-28">
          <!-- Encabezado de página solo para lectores de pantalla: el resto de
               títulos de esta pantalla son secundarios y sin un h1 no hay
               una cabecera principal que anunciar. -->
          <h1 class="sr-only">{{ t('dashboard.pageTitle') }}</h1>
          <div
            v-if="babies.babies.length > 1"
            class="dash-enter -mb-3 flex gap-2 overflow-x-auto pb-1"
          >
            <button
              v-for="baby in babies.babies"
              :key="baby.id"
              type="button"
              class="shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-[transform,background-color,color] duration-150 active:scale-95"
              :class="
                baby.id === babies.current?.id
                  ? 'baby-pill-active bg-brand text-brand-ink shadow-sm'
                  : 'bg-surface text-text-muted hover:text-text'
              "
              @click="onSwitchBaby(baby.id)"
            >
              {{ baby.name || t('dashboard.babySwitcher.unnamed') }}
            </button>
          </div>

          <!-- Recién cambiado de bebé y sin poder traer sus datos: que lo vacío de
               abajo no se lea como "no hay nada registrado". -->
          <div
            v-if="babies.dataMissing"
            role="alert"
            class="-mb-2 flex items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm"
          >
            <span>{{
              t('dashboard.babyDataMissing', {
                name: babies.current.name || t('dashboard.defaultBabyName'),
              })
            }}</span>
            <button type="button" class="shrink-0 font-semibold underline" @click="loadCurrentBaby">
              {{ t('common.retry') }}
            </button>
          </div>

          <div
            class="dash-enter -mb-2 relative overflow-hidden rounded-2xl p-5 text-brand-ink shadow-md"
            style="background: linear-gradient(155deg, var(--brand) 0%, var(--brand-teal) 130%)"
          >
            <span
              aria-hidden="true"
              class="pointer-events-none absolute -top-14 -right-8 h-36 w-36 rounded-full bg-white/15"
            ></span>
            <span
              aria-hidden="true"
              class="pointer-events-none absolute -bottom-9 left-1/4 h-20 w-20 rounded-full bg-white/10"
            ></span>

            <div class="absolute top-5 right-5 z-10 flex items-center gap-1.5">
              <button
                type="button"
                class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/20"
                :aria-label="babySettingsButtonLabel"
                @click="openSheet('settings')"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="h-4 w-4"
                >
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
              <span
                v-if="heroSexLabel"
                class="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-xs font-bold"
              >
                {{ heroSexLabel }}
              </span>
            </div>

            <button
              type="button"
              class="relative flex w-full flex-col items-start gap-1 text-left"
              :aria-expanded="inviteCodeExpanded"
              @click="inviteCodeExpanded = !inviteCodeExpanded"
            >
              <span
                class="flex items-center gap-1 pr-24 text-xs font-semibold tracking-wide text-brand-ink/80 uppercase"
              >
                {{ heroEyebrow }}
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="h-3.5 w-3.5 shrink-0 transition-transform"
                  :class="{ 'rotate-180': inviteCodeExpanded }"
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>

              <span class="flex w-full flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <span
                  v-if="heroHeadline.special"
                  class="font-display text-2xl font-extrabold text-balance"
                >
                  {{ heroHeadline.special }}
                </span>
                <span v-else-if="heroHeadline.value !== null" class="flex items-baseline gap-1.5">
                  <span class="font-display text-4xl leading-none font-extrabold">{{
                    heroHeadline.value
                  }}</span>
                  <span class="font-display text-base font-bold">{{ heroHeadline.unit }}</span>
                  <span v-if="heroHeadline.extra" class="font-display text-base font-bold">{{
                    heroHeadline.extra
                  }}</span>
                </span>
                <span v-else class="font-display text-xl font-bold text-balance">
                  {{ babies.current.name ?? t('dashboard.defaultBabyName') }}
                </span>

                <span v-if="heroDateLabel" class="text-xs whitespace-nowrap text-brand-ink/85">{{
                  heroDateLabel
                }}</span>
              </span>
            </button>
            <div
              v-if="inviteCodeExpanded"
              class="relative mt-3 flex items-center justify-between gap-2 rounded-xl bg-white/15 px-3 py-2 text-sm"
            >
              <span>{{ t('dashboard.inviteCodeLabel') }}</span>
              <div class="flex items-center gap-2">
                <code class="font-bold tracking-wider tabular-nums">{{ inviteCode }}</code>
                <button
                  type="button"
                  class="text-xs font-semibold underline underline-offset-2"
                  @click="onRegenerateInviteCode"
                >
                  {{ t('dashboard.regenerateInviteCode') }}
                </button>
              </div>
            </div>
          </div>

          <RouterLink
            v-if="babies.current && !isBorn"
            :to="{ name: 'contractions' }"
            class="card-interactive flex items-center gap-3 rounded-2xl p-4"
            @click="feedback.nav()"
          >
            <span
              class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sleep/15 text-sleep"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" class="h-5 w-5">
                <path
                  d="M15,1H9V3H15V1M11,14H13V8H11V14M19.03,7.39L20.45,5.97C20,5.46 19.55,5 19.04,4.56L17.62,6C16.07,4.74 14.12,4 12,4A9,9 0 0,0 3,13A9,9 0 0,0 12,22C17,22 21,17.97 21,13C21,10.88 20.26,8.93 19.03,7.39M12,20A7,7 0 0,1 5,13A7,7 0 0,1 12,6A7,7 0 0,1 19,13A7,7 0 0,1 12,20Z"
                />
              </svg>
            </span>
            <div class="min-w-0 flex-1">
              <div class="text-sm font-semibold">{{ t('contractions.linkCardTitle') }}</div>
              <div class="text-xs text-text-muted">{{ t('contractions.linkCardBody') }}</div>
            </div>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="h-4 w-4 shrink-0 text-text-muted"
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
          </RouterLink>

          <!-- Debajo de las tarjetas resumen cuando están activadas (para
               que "Sonidos" no se interponga entre la tarjeta del bebé y
               las tomas/sueño/pañales de hoy, lo primero que se mira al
               abrir la app) - si están desactivadas, o el bebé aún no ha
               nacido (TodaySummary ni siquiera se monta), se queda en su
               sitio de siempre, justo aquí. -->
          <SoundsLinkCard
            v-if="
              babies.current &&
              auth.user?.sounds_enabled &&
              !(isBorn && auth.user?.today_summary_enabled)
            "
          />

          <template v-if="isBorn">
            <!-- Sin conexión o con registros en cola: un aviso discreto en
                 vez de errores rojos al guardar. -->
            <div
              v-if="!isOnline || pendingCount > 0 || babies.hydratedFromSnapshot"
              class="flex items-center gap-2 rounded-2xl border border-border bg-surface-sunken px-3 py-2 text-xs text-text-muted"
              role="status"
            >
              <!-- Sin conexión: wifi tachado. Con conexión el aviso solo dice que
                   se está actualizando o enviando: flechas girando, no "sin wifi". -->
              <svg
                v-if="!isOnline"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-4 w-4 shrink-0"
                aria-hidden="true"
              >
                <path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.7" />
                <path d="M19 13a10 10 0 0 0-3-2M12 20h.01" />
              </svg>
              <svg
                v-else
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="h-4 w-4 shrink-0 motion-safe:animate-spin [animation-duration:1.6s]"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2" />
                <path d="M21 4v4.5h-4.5M3 20v-4.5h4.5" />
              </svg>
              <span>
                {{ isOnline ? '' : t('offline.banner') }}
                {{
                  babies.hydratedFromSnapshot
                    ? apiWaking && isOnline
                      ? t('offline.waking')
                      : t('offline.stale')
                    : ''
                }}
                {{
                  pendingCount > 0
                    ? t('offline.pending', { count: pendingCount }, pendingCount)
                    : ''
                }}
              </span>
            </div>
            <VitaminDReminderCard
              class="dash-enter -mb-2"
              :day="rhythmDate"
              @open-history="openSheet('vitaminDHistory')"
            />
            <!-- Solo mientras haya alguna medición en las últimas 48 h,
                 aunque el acceso "+ Temperatura" esté desactivado, y solo
                 si el ajuste "Panel de temperatura" no está apagado. -->
            <TemperatureCard
              v-if="auth.user?.temperature_panel_enabled !== false && lastTemperatures.length > 0"
              class="dash-enter"
              :temperatures="lastTemperatures"
              :date-locale="dateLocale"
              :under-three-months="babyUnderThreeMonths"
              @add="openSheet('temperature')"
            />
            <DailyAlertsCard
              v-if="visibleAlerts.length > 0"
              class="dash-enter"
              :alerts="visibleAlerts"
              @dismiss="onDismissAlert"
            />
            <!-- Arriba solo cuando hay algo en los próximos días; si no,
                 se queda más abajo junto a la de Estadísticas. -->
            <VaccinationsLinkCard
              v-if="babies.current?.vaccinations_enabled && upcomingVaccination"
              class="dash-enter"
              :upcoming="upcomingVaccination"
              :given="vaccinationsGiven"
              :total="vaccinationsTotal"
              :date-locale="dateLocale"
            />
            <TodaySummary
              v-if="auth.user?.today_summary_enabled && !rhythmDayNotice"
              class="dash-enter"
              :timeline="rhythmTimeline"
              :enabled-categories="enabledCategories"
              :day="rhythmDate"
            />
            <SoundsLinkCard
              v-if="babies.current && auth.user?.sounds_enabled && auth.user?.today_summary_enabled"
              class="dash-enter"
            />
            <StatsLinkCard v-if="auth.user?.stats_enabled" class="dash-enter" />
            <VaccinationsLinkCard
              v-if="babies.current?.vaccinations_enabled && !upcomingVaccination"
              class="dash-enter"
              :upcoming="null"
              :given="vaccinationsGiven"
              :total="vaccinationsTotal"
              :date-locale="dateLocale"
            />

            <section
              v-if="enabledCategories.includes('milestone')"
              class="dash-enter flex flex-col gap-2"
            >
              <h2 class="flex items-center gap-2 font-display text-base font-bold">
                <span class="h-4 w-1.5 shrink-0 rounded-full bg-milestone"></span>
                {{ t('dashboard.milestones.title') }}
              </h2>
              <MilestoneStories
                :milestones="babies.milestones"
                @open="viewingMilestoneId = $event"
                @create="openSheet('milestone')"
              />
            </section>

            <ul
              v-if="
                auth.user?.predictions_enabled &&
                isRhythmToday &&
                (enabledCategories.includes('feed') || enabledCategories.includes('sleep'))
              "
              class="dash-enter flex flex-col gap-2"
            >
              <EntryCard
                v-if="enabledCategories.includes('feed')"
                category="feed"
                :title="t('dashboard.feedPrediction.title')"
                :meta="feedPredictionLabel"
                :interactive="false"
                :pulsing="feedPredictionDue"
              />
              <EntryCard
                v-if="enabledCategories.includes('sleep')"
                category="sleep"
                :title="t('dashboard.sleepPrediction.title')"
                :meta="sleepPredictionLabel"
                :description="sleepWakeHint"
                :interactive="false"
                :pulsing="sleepPredictionDue"
              />
            </ul>

            <DailyRhythm
              class="dash-enter"
              :timeline="rhythmTimeline"
              :date-locale="dateLocale"
              :enabled-categories="enabledCategories"
              :day="rhythmDate"
              :is-today="isRhythmToday"
              :is-birth-day="isRhythmBirthDay"
              :min-day="babies.current?.birth_date ?? undefined"
              :empty-text="rhythmDayNotice"
              @prev="onRhythmPrevDay"
              @next="onRhythmNextDay"
              @select="onRhythmSelectDay"
            />
            <section class="dash-enter flex flex-col gap-2">
              <h2 class="flex items-center gap-2 font-display text-base font-bold">
                <span
                  class="h-4 w-1.5 shrink-0 rounded-full"
                  style="background: linear-gradient(180deg, var(--brand), var(--brand-teal))"
                ></span>
                {{ t('dashboard.timeline.title') }}
              </h2>
              <TransitionGroup
                tag="ul"
                name="entry-list"
                appear
                class="relative flex flex-col gap-2"
              >
                <template v-for="(item, index) in groupedTimeline" :key="item.key">
                  <!-- Fijo arriba al desplazar: al bajar
                       por las entradas de un día se sigue viendo de qué día son, hasta que
                       el separador del día siguiente lo tapa. Con el recuento del día solo
                       si el día está entero en la lista (ver groupTimelineByDay). -->
                  <li
                    v-if="item.kind === 'separator'"
                    class="sticky top-0 z-10 -mx-1 flex items-baseline justify-between gap-3 border-b border-border bg-bg px-1 pt-2 pb-1.5"
                    :style="{ '--stagger-index': index }"
                  >
                    <!-- La fecha nunca parte línea: abreviada por debajo de 400 px
                         ("Mié 28 oct"), y el recuento, más pequeño, es el que cede
                         (a dos líneas si hace falta) en vez de empujarla. -->
                    <span
                      class="shrink-0 font-display text-sm font-bold whitespace-nowrap text-brand-text"
                    >
                      <span class="min-[400px]:hidden">{{ item.shortLabel }}</span>
                      <span class="hidden min-[400px]:inline">{{ item.label }}</span>
                    </span>
                    <span
                      v-if="item.counts"
                      class="min-w-0 text-right text-[0.65rem] leading-tight text-text-muted tabular-nums"
                      >{{ dayCountsText(item.counts) }}</span
                    >
                  </li>
                  <EntryCard
                    v-else
                    :category="entryCategory(item.entry)"
                    :title="entryTitleFor(item.entry)"
                    :meta="formatTimeFor(item.entry.at)"
                    :meta-end="entryEndTimeFor(item.entry)"
                    :droplet-color="entryMilkDroplet(item.entry) ?? entryPeeDroplet(item.entry)"
                    :poop-color="entryPoopColor(item.entry)"
                    :emoji="entrySleepEmoji(item.entry)"
                    :emoji-pulsing="entrySleepPulsing(item.entry)"
                    :badge="
                      entryDuration(item.entry) ??
                      entryDiaperSizeLabelFor(item.entry) ??
                      entryTemperatureBadge(item.entry, t)
                    "
                    :gauge="entryTemperatureGauge(item.entry)"
                    :pending="!!item.entry.pending"
                    :swipe-to-delete="auth.user?.swipe_to_delete_enabled"
                    :style="{ '--stagger-index': index }"
                    @open="onOpenEntry(item.entry)"
                  >
                    <template
                      v-if="item.entry.type === 'sleep' && entrySleepPulsing(item.entry)"
                      #primaryAction
                    >
                      <button
                        type="button"
                        class="flex shrink-0 items-center gap-1 rounded-full bg-surface/70 px-3 py-1.5 text-xs font-bold text-sleep"
                        @click="onFinishSleep(item.entry.data)"
                      >
                        {{ t('dashboard.timeline.finishSleep') }}
                      </button>
                    </template>
                    <template
                      v-else-if="item.entry.type === 'feed' && entryFeedCanFinish(item.entry)"
                      #primaryAction
                    >
                      <button
                        type="button"
                        class="flex shrink-0 items-center gap-1 rounded-full bg-surface/70 px-3 py-1.5 text-xs font-bold text-feed"
                        @click="onFinishFeed(item.entry.data)"
                      >
                        {{ t('dashboard.timeline.finishFeed') }}
                      </button>
                    </template>
                    <template #actions>
                      <DeleteButton @click="onDeleteEntry(item.entry)" />
                    </template>
                  </EntryCard>
                </template>
              </TransitionGroup>
              <p
                v-if="visibleTimeline.length === 0"
                class="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-text-muted"
              >
                {{ rhythmDayNotice ?? t('dashboard.timeline.empty') }}
                <button
                  v-if="rhythmDayStatus === 'error' && !isRhythmToday"
                  type="button"
                  class="ml-1 font-semibold text-brand-text underline"
                  @click="goToRhythmDay(rhythmDate)"
                >
                  {{ t('common.retry') }}
                </button>
              </p>
            </section>

            <section v-if="enabledCategories.includes('growth')" class="flex flex-col gap-2">
              <h2 class="flex items-center gap-2 font-display text-base font-bold">
                <span class="h-4 w-1.5 shrink-0 rounded-full bg-growth"></span>
                {{ t('dashboard.growth.title') }}
              </h2>
              <TransitionGroup
                tag="ul"
                name="entry-list"
                appear
                class="relative flex flex-col gap-2"
              >
                <EntryCard
                  v-for="(measurement, index) in babies.growthMeasurements"
                  :key="measurement.id"
                  category="growth"
                  :title="growthTitle(measurement)"
                  :meta="new Date(measurement.measured_at).toLocaleDateString(dateLocale)"
                  :swipe-to-delete="auth.user?.swipe_to_delete_enabled"
                  :style="{ '--stagger-index': index }"
                  @open="openGrowthEdit(measurement)"
                >
                  <template #actions>
                    <DeleteButton @click="onDeleteGrowthMeasurement(measurement.id)" />
                  </template>
                </EntryCard>
              </TransitionGroup>
              <p
                v-if="babies.growthMeasurements.length === 0"
                class="rounded-2xl border border-dashed border-border p-4 text-center text-sm text-text-muted"
              >
                {{ t('dashboard.growth.empty') }}
              </p>
            </section>
          </template>
        </main>

        <ActionBar v-if="isBorn" :items="actionBarItems" @select="openSheet" />

        <BottomSheet :open="activeSheet === 'feed'" @update:open="closeSheet">
          <h3 class="mb-4 flex items-center gap-2 font-display text-base font-bold">
            <span
              class="grid h-7 w-7 place-items-center rounded-lg"
              :class="[categoryText.feed, categoryBg.feed]"
            >
              <CategoryIcon category="feed" class="h-4 w-4" />
            </span>
            {{ editingFeedId ? t('dashboard.feedForm.editTitle') : t('dashboard.quickLog.feed') }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSubmitFeed">
            <SegmentedControl v-model="feedType" :options="feedTypeOptions" />
            <SegmentedControl
              v-if="feedType === 'pecho'"
              v-model="feedSide"
              :options="feedSideOptions"
            />
            <div v-if="feedType === 'pecho'">
              <span class="field-label">{{ t('dashboard.feedForm.milkTypeLabel') }}</span>
              <div class="grid grid-cols-2 gap-2">
                <button
                  v-for="option in feedMilkTypeOptions"
                  :key="option.value"
                  type="button"
                  class="flex items-center justify-center gap-1.5 rounded-xl border-2 px-3 py-2 text-sm font-semibold transition-colors"
                  :class="
                    feedMilkType === option.value
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-pressed="feedMilkType === option.value"
                  @click="onSelectFeedMilkType(option.value)"
                >
                  <svg
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    stroke-width="1.5"
                    class="h-3.5 w-3.5 shrink-0"
                    :style="{ fill: option.color }"
                    aria-hidden="true"
                  >
                    <path d="M12 2s7 8.5 7 13a7 7 0 0 1-14 0c0-4.5 7-13 7-13Z" />
                  </svg>
                  {{ option.label }}
                </button>
              </div>
            </div>
            <div v-if="feedType === 'pecho'">
              <span class="field-label">{{ t('dashboard.feedForm.durationLabel') }}</span>
              <div
                class="grid grid-cols-4 items-center gap-1.5"
                data-testid="feed-duration-options"
              >
                <button
                  type="button"
                  class="col-span-2 rounded-full border-2 px-1 py-1.5 whitespace-nowrap text-sm font-semibold transition-colors"
                  :class="
                    feedDurationMinutes === null
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-pressed="feedDurationMinutes === null"
                  @click="onSelectFeedDuration(null)"
                >
                  {{ t('dashboard.feedForm.durationUnspecified') }}
                </button>
                <button
                  v-for="minutes in feedDurationOptions"
                  :key="minutes"
                  type="button"
                  class="rounded-full border-2 px-1 py-1.5 whitespace-nowrap text-sm font-semibold transition-colors"
                  :class="
                    feedDurationMinutes === minutes
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-pressed="feedDurationMinutes === minutes"
                  @click="onSelectFeedDuration(minutes)"
                >
                  {{ feedDurationLabel(minutes) }}
                </button>
              </div>
            </div>
            <div v-if="feedType === 'biberon'">
              <label for="feed-amount" class="field-label">{{
                t('dashboard.feedForm.amount')
              }}</label>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border text-lg font-bold text-brand-text transition-transform active:scale-90 active:bg-brand/10"
                  :aria-label="t('dashboard.feedForm.amountDecrease')"
                  @pointerdown="startFeedAmountRepeat(-10)"
                  @pointerup="stopFeedAmountRepeat"
                  @pointercancel="stopFeedAmountRepeat"
                  @pointerleave="stopFeedAmountRepeat"
                >
                  −
                </button>
                <input
                  id="feed-amount"
                  v-model="feedAmountMl"
                  type="number"
                  min="1"
                  required
                  class="field-input text-center"
                />
                <button
                  type="button"
                  class="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border text-lg font-bold text-brand-text transition-transform active:scale-90 active:bg-brand/10"
                  :aria-label="t('dashboard.feedForm.amountIncrease')"
                  @pointerdown="startFeedAmountRepeat(10)"
                  @pointerup="stopFeedAmountRepeat"
                  @pointercancel="stopFeedAmountRepeat"
                  @pointerleave="stopFeedAmountRepeat"
                >
                  +
                </button>
              </div>
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.feedForm.when') }}</span>
              <DateTimeWheel
                v-model="feedStartedAt"
                :min="minDateTime"
                :date-locale="dateLocale"
                :ariaLabel="t('dashboard.feedForm.when')"
              />
            </div>
            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button v-press type="submit" :disabled="savingFeed" class="btn-primary flex-1">
                {{ savingFeed ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </form>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'sleep'" @update:open="closeSheet">
          <h3 class="mb-4 flex items-center gap-2 font-display text-base font-bold">
            <span
              class="grid h-7 w-7 place-items-center rounded-lg"
              :class="[categoryText.sleep, categoryBg.sleep]"
            >
              <CategoryIcon category="sleep" class="h-4 w-4" />
            </span>
            {{
              editingSleepId ? t('dashboard.sleepForm.editTitle') : t('dashboard.quickLog.sleep')
            }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSubmitSleep">
            <div>
              <span class="field-label">{{ t('dashboard.sleepForm.start') }}</span>
              <DateTimeWheel
                v-model="sleepStartedAt"
                :min="minDateTime"
                :date-locale="dateLocale"
                :ariaLabel="t('dashboard.sleepForm.start')"
              />
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.sleepForm.end') }}</span>
              <div
                class="flex items-center justify-between gap-4 rounded-xl border border-border px-3 py-2.5"
              >
                <span class="text-sm font-medium">{{ t('dashboard.sleepForm.stillOngoing') }}</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="sleepStillOngoing"
                  :aria-label="t('dashboard.sleepForm.stillOngoing')"
                  class="relative h-7 w-12 shrink-0 rounded-full transition-colors duration-150"
                  :class="sleepStillOngoing ? 'bg-brand' : 'bg-surface-sunken'"
                  @click="onToggleSleepStillOngoing"
                >
                  <span
                    class="switch-thumb absolute top-0.5 h-6 w-6 rounded-full bg-surface shadow-sm"
                    :style="{ left: sleepStillOngoing ? '22px' : '2px' }"
                  ></span>
                </button>
              </div>
              <!-- A diferencia de "Empieza", esta rueda no siempre está
                   presente - un sueño que sigue en curso no tiene fin
                   que elegir todavía, y a diferencia del <input
                   type="datetime-local"> nativo que sustituye, la
                   rueda no tiene forma de representar "vacío". -->
              <DateTimeWheel
                v-if="!sleepStillOngoing"
                v-model="sleepEndedAt"
                class="mt-2"
                :min="sleepStartedAt || minDateTime"
                :date-locale="dateLocale"
                :ariaLabel="t('dashboard.sleepForm.end')"
              />
            </div>
            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button v-press type="submit" :disabled="savingSleep" class="btn-primary flex-1">
                {{ savingSleep ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </form>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'temperature'" @update:open="closeSheet">
          <h3 class="mb-4 flex items-center gap-2 font-display text-base font-bold">
            <span
              class="grid h-7 w-7 place-items-center rounded-lg"
              :class="[categoryText.temperature, categoryBg.temperature]"
            >
              <CategoryIcon category="temperature" class="h-4 w-4" />
            </span>
            {{
              editingTemperatureId
                ? t('dashboard.temperatureForm.editTitle')
                : t('dashboard.quickLog.temperature')
            }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSubmitTemperature">
            <div>
              <label for="temperature-celsius" class="field-label">{{
                t('dashboard.temperatureForm.value')
              }}</label>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border text-lg font-bold text-brand-text transition-transform active:scale-90 active:bg-brand/10"
                  :aria-label="t('dashboard.temperatureForm.decrease')"
                  @click="adjustTemperature(-0.1)"
                >
                  −
                </button>
                <div class="relative flex-1">
                  <input
                    id="temperature-celsius"
                    v-model="temperatureCelsius"
                    type="number"
                    inputmode="decimal"
                    min="34"
                    max="43"
                    step="0.1"
                    required
                    class="field-input pr-10 text-center"
                  />
                  <span
                    class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-text-muted"
                    >°C</span
                  >
                </div>
                <button
                  type="button"
                  class="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border text-lg font-bold text-brand-text transition-transform active:scale-90 active:bg-brand/10"
                  :aria-label="t('dashboard.temperatureForm.increase')"
                  @click="adjustTemperature(0.1)"
                >
                  +
                </button>
              </div>
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.temperatureForm.methodLabel') }}</span>
              <div
                class="flex flex-wrap items-center gap-2"
                role="radiogroup"
                :aria-label="t('dashboard.temperatureForm.methodLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  class="rounded-full border-2 px-3 py-1.5 text-sm font-semibold transition-colors"
                  :class="
                    temperatureMethod === ''
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-checked="temperatureMethod === ''"
                  @click="onSelectTemperatureMethod('')"
                >
                  {{ t('dashboard.temperatureForm.methodUnspecified') }}
                </button>
                <button
                  v-for="method in TEMPERATURE_METHODS"
                  :key="method"
                  type="button"
                  role="radio"
                  class="rounded-full border-2 px-3 py-1.5 text-sm font-semibold transition-colors"
                  :class="
                    temperatureMethod === method
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-checked="temperatureMethod === method"
                  @click="onSelectTemperatureMethod(method)"
                >
                  {{ temperatureMethodLabels[method] }}
                </button>
              </div>
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.temperatureForm.when') }}</span>
              <DateTimeWheel
                v-model="temperatureMeasuredAt"
                :min="minDateTime"
                :date-locale="dateLocale"
                :ariaLabel="t('dashboard.temperatureForm.when')"
              />
            </div>
            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button
                v-press
                type="submit"
                :disabled="savingTemperature"
                class="btn-primary flex-1"
              >
                {{ savingTemperature ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </form>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'diaper'" @update:open="closeSheet">
          <h3 class="mb-4 flex items-center gap-2 font-display text-base font-bold">
            <span
              class="grid h-7 w-7 place-items-center rounded-lg"
              :class="[categoryText.diaper, categoryBg.diaper]"
            >
              <CategoryIcon category="diaper" class="h-4 w-4" />
            </span>
            {{
              editingDiaperId ? t('dashboard.diaperForm.editTitle') : t('dashboard.quickLog.diaper')
            }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSubmitDiaper">
            <div class="grid grid-cols-3 gap-2">
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-sm font-semibold transition-colors"
                :class="
                  diaperType === 'mojado'
                    ? 'border-brand bg-brand/10 text-brand-text'
                    : 'border-border text-text-muted'
                "
                :aria-pressed="diaperType === 'mojado'"
                @click="onSelectDiaperType('mojado')"
              >
                <svg
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="1.5"
                  class="h-3.5 w-3.5 shrink-0"
                  :style="{ fill: DIAPER_PEE_COLOR }"
                  aria-hidden="true"
                >
                  <path d="M12 2s7 8.5 7 13a7 7 0 0 1-14 0c0-4.5 7-13 7-13Z" />
                </svg>
                {{ t('dashboard.diaperForm.wet') }}
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-sm font-semibold transition-colors"
                :class="
                  diaperType === 'sucio'
                    ? 'border-brand bg-brand/10 text-brand-text'
                    : 'border-border text-text-muted'
                "
                :aria-pressed="diaperType === 'sucio'"
                @click="onSelectDiaperType('sucio')"
              >
                <svg
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="1"
                  class="h-3.5 w-3.5 shrink-0"
                  :style="{ fill: diaperPoopIconColor }"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="18" r="5.5" />
                  <circle cx="12" cy="13" r="4.3" />
                  <circle cx="12" cy="9" r="3.2" />
                  <circle cx="12" cy="6" r="2" />
                </svg>
                {{ t('dashboard.diaperForm.dirty') }}
              </button>
              <button
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-xl border-2 px-2 py-2 text-sm font-semibold transition-colors"
                :class="
                  diaperType === 'ambos'
                    ? 'border-brand bg-brand/10 text-brand-text'
                    : 'border-border text-text-muted'
                "
                :aria-label="t('dashboard.diaperForm.both')"
                :aria-pressed="diaperType === 'ambos'"
                @click="onSelectDiaperType('ambos')"
              >
                <svg
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="1.5"
                  class="h-3.5 w-3.5 shrink-0"
                  :style="{ fill: DIAPER_PEE_COLOR }"
                  aria-hidden="true"
                >
                  <path d="M12 2s7 8.5 7 13a7 7 0 0 1-14 0c0-4.5 7-13 7-13Z" />
                </svg>
                <svg
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="1"
                  class="h-3.5 w-3.5 shrink-0"
                  :style="{ fill: diaperPoopIconColor }"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="18" r="5.5" />
                  <circle cx="12" cy="13" r="4.3" />
                  <circle cx="12" cy="9" r="3.2" />
                  <circle cx="12" cy="6" r="2" />
                </svg>
              </button>
            </div>
            <div v-if="diaperType !== 'mojado'">
              <span class="field-label">{{ t('dashboard.diaperForm.colorLabel') }}</span>
              <div class="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  class="rounded-full border-2 px-3 py-1.5 text-sm font-semibold transition-colors"
                  :class="
                    diaperResidueColor === ''
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-pressed="diaperResidueColor === ''"
                  @click="onSelectDiaperResidueColor('')"
                >
                  {{ t('dashboard.diaperForm.colorUnspecified') }}
                </button>
                <button
                  v-for="swatch in diaperResidueColorSwatches"
                  :key="swatch.value"
                  type="button"
                  class="grid h-9 w-9 shrink-0 place-items-center rounded-full transition-shadow"
                  :class="
                    diaperResidueColor === swatch.value
                      ? 'ring-2 ring-brand ring-offset-2 ring-offset-surface'
                      : ''
                  "
                  :style="{ backgroundColor: swatch.color }"
                  :aria-label="swatch.label"
                  :aria-pressed="diaperResidueColor === swatch.value"
                  @click="onSelectDiaperResidueColor(swatch.value)"
                >
                  <svg
                    v-if="diaperResidueColor === swatch.value"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="white"
                    stroke-width="3"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="h-4 w-4"
                    aria-hidden="true"
                  >
                    <path d="M5 13l4 4L19 7" />
                  </svg>
                </button>
              </div>
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.diaperForm.sizeLabel') }}</span>
              <div
                class="flex flex-wrap items-center gap-2"
                role="radiogroup"
                :aria-label="t('dashboard.diaperForm.sizeLabel')"
              >
                <button
                  type="button"
                  role="radio"
                  class="rounded-full border-2 px-3 py-1.5 text-sm font-semibold transition-colors"
                  :class="
                    diaperSize === ''
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-checked="diaperSize === ''"
                  @click="onSelectDiaperSize('')"
                >
                  {{ t('dashboard.diaperForm.sizeUnspecified') }}
                </button>
                <button
                  v-for="size in DIAPER_SIZES"
                  :key="size"
                  type="button"
                  role="radio"
                  class="rounded-full border-2 px-3 py-1.5 text-sm font-semibold transition-colors"
                  :class="
                    diaperSize === size
                      ? 'border-brand bg-brand/10 text-brand-text'
                      : 'border-border text-text-muted'
                  "
                  :aria-checked="diaperSize === size"
                  @click="onSelectDiaperSize(size)"
                >
                  {{ size }}
                </button>
              </div>
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.diaperForm.when') }}</span>
              <DateTimeWheel
                v-model="diaperChangedAt"
                :min="minDateTime"
                :date-locale="dateLocale"
                :ariaLabel="t('dashboard.diaperForm.when')"
              />
            </div>
            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button v-press type="submit" :disabled="savingDiaper" class="btn-primary flex-1">
                {{ savingDiaper ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </form>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'growth'" @update:open="closeSheet">
          <h3 class="mb-4 flex items-center gap-2 font-display text-base font-bold">
            <span
              class="grid h-7 w-7 place-items-center rounded-lg"
              :class="[categoryText.growth, categoryBg.growth]"
            >
              <CategoryIcon category="growth" class="h-4 w-4" />
            </span>
            {{
              editingGrowthId ? t('dashboard.growthForm.editTitle') : t('dashboard.quickLog.growth')
            }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSubmitGrowth">
            <div>
              <label for="growth-measured-at" class="field-label">{{
                t('dashboard.growthForm.date')
              }}</label>
              <input
                id="growth-measured-at"
                v-model="growthMeasuredAt"
                type="date"
                :min="minDate"
                required
                class="field-input"
              />
            </div>
            <div>
              <label for="growth-weight" class="field-label">{{
                t('dashboard.growthForm.weight')
              }}</label>
              <input
                id="growth-weight"
                v-model="growthWeightKg"
                type="number"
                min="0.1"
                step="0.01"
                class="field-input"
              />
            </div>
            <div>
              <label for="growth-height" class="field-label">{{
                t('dashboard.growthForm.height')
              }}</label>
              <input
                id="growth-height"
                v-model="growthHeightCm"
                type="number"
                min="1"
                step="0.1"
                class="field-input"
              />
            </div>
            <div>
              <label for="growth-head" class="field-label">{{
                t('dashboard.growthForm.headCircumference')
              }}</label>
              <input
                id="growth-head"
                v-model="growthHeadCircumferenceCm"
                type="number"
                min="1"
                step="0.1"
                class="field-input"
              />
            </div>
            <p v-if="growthError" role="alert" class="text-sm font-medium text-danger">
              {{ growthError }}
            </p>
            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button v-press type="submit" :disabled="savingGrowth" class="btn-primary flex-1">
                {{ savingGrowth ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </form>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'milestone'" @update:open="closeSheet">
          <h3 class="mb-4 flex items-center gap-2 font-display text-base font-bold">
            <span
              class="grid h-7 w-7 place-items-center rounded-lg"
              :class="[categoryText.milestone, categoryBg.milestone]"
            >
              <CategoryIcon category="milestone" class="h-4 w-4" />
            </span>
            {{
              editingMilestoneId
                ? t('dashboard.milestoneForm.editTitle')
                : t('dashboard.quickLog.milestone')
            }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSubmitMilestone">
            <div>
              <label for="milestone-achieved-at" class="field-label">{{
                t('dashboard.milestoneForm.date')
              }}</label>
              <input
                id="milestone-achieved-at"
                v-model="milestoneAchievedAt"
                type="date"
                :min="minDate"
                required
                class="field-input"
              />
            </div>
            <div>
              <span class="field-label">{{ t('dashboard.milestoneForm.category') }}</span>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="category in milestoneCategories"
                  :key="category"
                  type="button"
                  class="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors"
                  :class="
                    milestoneCategory === category
                      ? 'border-milestone bg-milestone/15 text-milestone'
                      : 'border-border text-text-muted'
                  "
                  @click="selectMilestoneCategory(category)"
                >
                  <span>{{ milestoneCategoryEmoji[category] }}</span>
                  <span>{{ t(`dashboard.milestoneForm.categories.${category}`) }}</span>
                </button>
              </div>
            </div>
            <div>
              <label for="milestone-title" class="field-label">{{
                t('dashboard.milestoneForm.title')
              }}</label>
              <input
                id="milestone-title"
                v-model="milestoneTitle"
                type="text"
                required
                class="field-input"
              />
            </div>
            <div>
              <label for="milestone-description" class="field-label">{{
                t('dashboard.milestoneForm.description')
              }}</label>
              <textarea
                id="milestone-description"
                v-model="milestoneDescription"
                rows="2"
                :placeholder="milestoneDescriptionPrompt"
                class="field-input"
              ></textarea>
            </div>
            <div>
              <label for="milestone-photo" class="field-label">{{
                t('dashboard.milestoneForm.photo')
              }}</label>
              <div
                v-if="milestoneExistingPhotoUrl && !milestoneRemovePhoto"
                class="mb-2 flex items-center gap-3"
              >
                <img
                  :src="milestoneExistingPhotoUrl"
                  alt=""
                  class="h-14 w-14 rounded-lg object-cover"
                />
                <button
                  type="button"
                  class="text-sm font-semibold text-danger"
                  @click="milestoneRemovePhoto = true"
                >
                  {{ t('dashboard.milestoneForm.removePhoto') }}
                </button>
              </div>
              <input
                id="milestone-photo"
                type="file"
                accept="image/*"
                class="w-full text-sm text-text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-brand/15 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-text"
                @change="onMilestonePhotoChange"
              />
            </div>
            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button v-press type="submit" :disabled="savingMilestone" class="btn-primary flex-1">
                {{ savingMilestone ? t('common.saving') : t('common.save') }}
              </button>
            </div>
          </form>
        </BottomSheet>

        <MilestoneStoryViewer
          v-if="viewingMilestone"
          :milestone="viewingMilestone"
          :index="viewingMilestoneIndex"
          :total="babies.milestones.length"
          :is-first="viewingMilestoneIndex === 0"
          :is-last="viewingMilestoneIndex === babies.milestones.length - 1"
          :is-liked="isLikedByMe"
          :date-locale="dateLocale"
          @close="closeMilestoneDetail"
          @prev="goToPrevMilestone"
          @next="goToNextMilestone"
          @edit="openMilestoneEdit(viewingMilestone)"
          @delete="onDeleteViewingMilestone"
          @toggle-like="onToggleMilestoneLike"
        />

        <BottomSheet :open="activeSheet === 'settings'" @update:open="closeSheet">
          <h3 class="mb-4 font-display text-base font-bold">
            {{ t('dashboard.babySettingsButton') }}
          </h3>
          <form class="flex flex-col gap-4" @submit.prevent="onSaveBabySettings">
            <div>
              <span class="field-label">{{ t('dashboard.babySettings.sexLabel') }}</span>
              <SegmentedControl v-model="babySex" :options="babySexOptions" />
            </div>
            <div>
              <label for="baby-birth-date" class="field-label">{{
                t('dashboard.babySettings.birthDate')
              }}</label>
              <input id="baby-birth-date" v-model="babyBirthDate" type="date" class="field-input" />
            </div>

            <div class="border-t border-border pt-4">
              <div class="flex items-center justify-between gap-3">
                <span class="field-label mb-0">{{
                  t('dashboard.babySettings.vitaminD.title')
                }}</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="vitaminDEnabled"
                  :aria-label="t('dashboard.babySettings.vitaminD.enableLabel')"
                  class="relative h-6 w-11 shrink-0 rounded-full transition-colors"
                  :class="vitaminDEnabled ? 'bg-brand' : 'bg-surface-sunken'"
                  @click="vitaminDEnabled = !vitaminDEnabled"
                >
                  <span
                    class="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all"
                    :style="{ left: vitaminDEnabled ? '22px' : '2px' }"
                  />
                </button>
              </div>
              <p class="mt-1 text-xs text-text-muted">
                {{ t('dashboard.babySettings.vitaminD.description') }}
              </p>
            </div>

            <!-- Una debajo de otra, no lado a lado: el <input type="date">
                 nativo del móvil tiene un ancho mínimo propio que no se
                 deja encoger, y en dos columnas la fecha de fin se salía
                 del marco. A todo el ancho, igual que la fecha de
                 nacimiento de arriba. -->
            <div v-if="vitaminDEnabled" class="flex flex-col gap-3">
              <div class="min-w-0">
                <label for="vitamin-d-start" class="field-label">{{
                  t('dashboard.babySettings.vitaminD.startDateLabel')
                }}</label>
                <input
                  id="vitamin-d-start"
                  v-model="vitaminDStartDate"
                  type="date"
                  class="field-input w-full min-w-0"
                />
              </div>
              <div class="min-w-0">
                <label for="vitamin-d-end" class="field-label">{{
                  t('dashboard.babySettings.vitaminD.endDateLabel')
                }}</label>
                <input
                  id="vitamin-d-end"
                  v-model="vitaminDEndDate"
                  type="date"
                  class="field-input w-full min-w-0"
                />
              </div>
            </div>

            <!-- Vacunas y revisiones: por bebé, como la vitamina D. La
                 comunidad decide la plantilla de vacunas. -->
            <div class="border-t border-border pt-4">
              <div class="flex items-center justify-between gap-3">
                <span class="field-label mb-0">{{
                  t('dashboard.babySettings.vaccinations.title')
                }}</span>
                <button
                  type="button"
                  role="switch"
                  :aria-checked="vaccinationsEnabled"
                  :aria-label="t('dashboard.babySettings.vaccinations.title')"
                  class="relative h-6 w-11 shrink-0 rounded-full transition-colors"
                  :class="vaccinationsEnabled ? 'bg-brand' : 'bg-surface-sunken'"
                  @click="vaccinationsEnabled = !vaccinationsEnabled"
                >
                  <span
                    class="absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all"
                    :style="{ left: vaccinationsEnabled ? '22px' : '2px' }"
                  />
                </button>
              </div>
              <p class="mt-1 text-xs text-text-muted">
                {{ t('dashboard.babySettings.vaccinations.description') }}
              </p>
            </div>

            <div v-if="vaccinationsEnabled" class="min-w-0">
              <label for="baby-region" class="field-label">{{
                t('dashboard.babySettings.vaccinations.region')
              }}</label>
              <select id="baby-region" v-model="babyRegion" class="field-input w-full min-w-0">
                <option value="">{{ t('dashboard.babySettings.vaccinations.regionNone') }}</option>
                <option v-for="region in REGIONS" :key="region" :value="region">
                  {{ t(`regions.${region}`) }}
                </option>
              </select>
              <p class="mt-1 text-xs text-text-muted">
                {{ t('dashboard.babySettings.vaccinations.regionHint') }}
              </p>
            </div>

            <div class="mt-1 flex gap-3">
              <button type="button" class="btn-ghost flex-1" @click="cancelSheet">
                {{ t('common.cancel') }}
              </button>
              <button
                v-press
                type="submit"
                :disabled="savingBabySettings"
                class="btn-primary flex-1"
              >
                {{ t('common.save') }}
              </button>
            </div>
          </form>

          <div class="mt-6 flex flex-col gap-3 border-t border-border pt-5">
            <button
              type="button"
              class="text-center text-sm font-semibold text-brand-text"
              @click="openSheet('addBaby')"
            >
              {{ t('dashboard.babySettings.addAnotherBaby') }}
            </button>

            <button
              v-if="!confirmingLeave"
              type="button"
              class="text-center text-sm font-semibold text-danger"
              @click="confirmingLeave = true"
            >
              {{ t('dashboard.babySettings.leaveBaby') }}
            </button>
            <Transition name="confirm-warn">
              <div v-if="confirmingLeave" class="flex flex-col gap-3">
                <p class="text-sm text-text-muted">
                  {{ t('dashboard.babySettings.leaveConfirm') }}
                </p>
                <p v-if="leaveError" role="alert" class="text-sm font-medium text-danger">
                  {{ leaveError }}
                </p>
                <div class="flex gap-3">
                  <button type="button" class="btn-ghost flex-1" @click="cancelLeaveBaby">
                    {{ t('common.cancel') }}
                  </button>
                  <button
                    v-press
                    type="button"
                    :disabled="leaving"
                    class="btn-primary flex-1 !bg-danger !text-surface"
                    @click="onLeaveBaby"
                  >
                    {{
                      leaving
                        ? t('dashboard.babySettings.leaving')
                        : t('dashboard.babySettings.leaveConfirmYes')
                    }}
                  </button>
                </div>
                <template v-if="isSoleCaregiver">
                  <p class="text-sm text-text-muted">
                    {{ t('dashboard.babySettings.deleteBabyPrompt') }}
                  </p>
                  <p v-if="deleteBabyError" role="alert" class="text-sm font-medium text-danger">
                    {{ deleteBabyError }}
                  </p>
                  <button
                    v-press
                    type="button"
                    :disabled="deletingBaby"
                    class="btn-primary !bg-danger !text-surface"
                    @click="onDeleteBaby"
                  >
                    {{
                      deletingBaby
                        ? t('dashboard.babySettings.deletingBaby')
                        : t('dashboard.babySettings.deleteBabyConfirmYes')
                    }}
                  </button>
                </template>
              </div>
            </Transition>
          </div>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'vitaminDHistory'" @update:open="closeSheet">
          <h3 class="mb-4 font-display text-base font-bold">
            {{ t('dashboard.babySettings.vitaminD.recentDosesTitle') }}
          </h3>
          <div class="flex flex-col gap-1.5">
            <div
              v-for="day in vitaminDRecentDosesByDate"
              :key="day.date"
              class="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken px-3 py-1.5 text-sm"
            >
              <span>{{ formatDoseDate(day.date) }}</span>
              <div class="flex gap-2">
                <button
                  type="button"
                  class="rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-60"
                  :class="day.given === true ? 'bg-growth-strong text-white' : 'text-text-muted'"
                  :disabled="savingVitaminDDoseDate === day.date"
                  @click="onToggleVitaminDDose(day.date, true)"
                >
                  {{ t('dashboard.babySettings.vitaminD.doseGiven') }}
                </button>
                <button
                  type="button"
                  class="rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-60"
                  :class="day.given !== true ? 'bg-danger text-surface' : 'text-text-muted'"
                  :disabled="savingVitaminDDoseDate === day.date"
                  @click="onToggleVitaminDDose(day.date, false)"
                >
                  {{ t('dashboard.babySettings.vitaminD.doseNotGiven') }}
                </button>
              </div>
            </div>
          </div>
        </BottomSheet>

        <BottomSheet :open="activeSheet === 'addBaby'" @update:open="closeSheet">
          <h3 class="mb-4 font-display text-base font-bold">
            {{ t('dashboard.babySettings.addAnotherBaby') }}
          </h3>

          <section>
            <BabyOnboardingWizard
              ref="addBabyWizardRef"
              :date-locale="dateLocale"
              @created="onBabyWizardCreated"
            />
          </section>

          <section class="mt-6 flex flex-col gap-4 border-t border-border pt-5">
            <h4 class="font-display text-sm font-bold">
              {{ t('dashboard.onboarding.joinTitle') }}
            </h4>
            <form class="flex flex-col gap-4" @submit.prevent="onJoinBaby">
              <div>
                <label for="add-invite-code" class="field-label">{{
                  t('dashboard.onboarding.inviteCode')
                }}</label>
                <input
                  id="add-invite-code"
                  v-model="inviteCodeInput"
                  type="text"
                  required
                  class="field-input uppercase tracking-widest"
                />
              </div>
              <p v-if="joinError" role="alert" class="text-sm font-medium text-danger">
                {{ joinError }}
              </p>
              <button v-press type="submit" :disabled="joiningBaby" class="btn-primary">
                {{ t('dashboard.onboarding.join') }}
              </button>
            </form>
          </section>
        </BottomSheet>
      </template>
    </template>
  </div>
</template>
