<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '@/stores/auth'
import { useBabiesStore } from '@/stores/babies'
import { useToastStore } from '@/stores/toast'
import { useFeedback } from '@/composables/useFeedback'
import { useDateLocale } from '@/composables/useDateLocale'
import AppMark from '@/components/AppMark.vue'
import HourBucketChart from '@/components/HourBucketChart.vue'
import GrowthLineChart from '@/components/GrowthLineChart.vue'
import WeeklyTrendChart from '@/components/WeeklyTrendChart.vue'
import ActivityHeatmap from '@/components/ActivityHeatmap.vue'
import WeeklySleep from '@/components/WeeklySleep.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import BottomSheet from '@/components/BottomSheet.vue'
import TemperaturePeriodChart from '@/components/TemperaturePeriodChart.vue'
import { requestErrorMessage } from '@/lib/api'
import { downloadBlob } from '@/lib/downloadBlob'
import {
  summarizeSleepStats,
  summarizeFeedStats,
  summarizeDiaperStats,
  summarizeGrowthStats,
  summarizeWeeklyTrend,
  summarizeWeekComparison,
  summarizeActivityHeatmap,
  summarizeVitaminDStats,
  buildStatsExportPayload,
  filterByPeriod,
  filterPreviousPeriod,
  findLastPoopAt,
  summarizePeriodDeltas,
  summarizeTemperatureStats,
  summarizeVaccinationStats,
  periodStart,
  type StatsPeriod,
  type StatsExportMode,
  SUMMARY_PERIOD,
} from '@/lib/stats'
import { summarizeSleepByDay } from '@/lib/sleepHistory'
import { ALL_CATEGORIES, type Category } from '@/lib/category'
import { DIAPER_RESIDUE_COLOR_HEX } from '@/lib/diaperResidueColor'
import { FEVER_THRESHOLD_CELSIUS, formatCelsius } from '@/lib/timelineEntry'
import { parseDateOnly } from '@/lib/localDate'
import { formatDecimal, formatDurationMinutes, formatHoursShort } from '@/lib/formatNumber'
import {
  ageInMonths,
  compareToRange,
  formatWakeRange,
  totalSleepReference,
  wakeWindowReference,
} from '@/lib/sleepReference'
import type { DiaperResidueColor, DiaperSize } from '@/stores/babies'

const { t } = useI18n()
const auth = useAuthStore()
const babies = useBabiesStore()
const toast = useToastStore()
const feedback = useFeedback()

const dateLocale = useDateLocale()

// Mismo significado que ya usa la barra de accesos del dashboard
// (`enabledCategories` en `DashboardView.vue`) y el propio backend:
// `null` = las 5 categorías visibles, sin personalizar. Un bloque de
// estadísticas que ya no se accede a diario (p.ej. sueño, si el
// cuidador lo desactivó) no debería seguir apareciendo aquí solo
// porque haya datos antiguos - el ajuste es "no me interesa esto",
// no "no he logueado nada todavía".
const enabledCategories = computed<Category[]>(
  () => auth.user?.action_bar_categories ?? [...ALL_CATEGORIES],
)

const loading = ref(true)
// Algo no se ha podido traer (sin conexión, la API despertando): sin este aviso, lo que
// falta se leía como "todavía no hay datos suficientes".
const loadFailed = ref(false)

async function load() {
  loading.value = true
  loadFailed.value = false
  try {
    // Al navegar desde el Dashboard, `babies.current` ya está cargado
    // (el propio Dashboard llama a `fetchCurrent()` en su `onMounted`).
    // Pero entrando directo aquí (recarga de página, enlace compartido),
    // el store de Pinia arranca desde cero y `fetchStatsData()`/
    // `fetchGrowthMeasurements()` se cortan en seco (dependen de
    // `babies.current`) si nadie lo ha pedido todavía - mismo motivo por
    // el que ContractionsView.vue hace este mismo chequeo.
    if (!babies.current) {
      await babies.fetchCurrent()
    }
    const results = await Promise.allSettled([
      babies.fetchStatsData(),
      babies.fetchGrowthMeasurements(),
      // Las bandas de la OMS son un extra: si fallan, la gráfica sale
      // igual, solo sin ellas.
      babies.fetchGrowthReference().catch(() => {}),
      babies.current?.vaccinations_enabled ? babies.fetchVaccinations() : Promise.resolve(),
      babies.fetchVitaminDSchedule(),
      babies.fetchAllVitaminDDoses(),
    ])
    loadFailed.value = results.some((result) => result.status === 'rejected')
  } catch {
    loadFailed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(load)

// Tomas, sueño y pañales se calculan sobre este periodo (ver
// `StatsPeriod` en lib/stats.ts); tendencia semanal, mapa de actividad,
// crecimiento y "Sueño esta semana" siguen sobre todo el historial.
const period = ref<StatsPeriod>('7d')
const periodOptions = computed(() => [
  { value: '7d' as const, label: t('stats.period.last7') },
  { value: '30d' as const, label: t('stats.period.last30') },
  { value: 'all' as const, label: t('stats.period.all') },
])

const periodSleeps = computed(() =>
  filterByPeriod(babies.statsSleeps, (s) => s.started_at, period.value),
)
const periodFeeds = computed(() =>
  filterByPeriod(babies.statsFeeds, (f) => f.started_at, period.value),
)
// Temperatura: sobre el periodo elegido, como tomas/sueño/pañales. El
// bloque solo aparece si el bebé tiene alguna medición registrada.
const hasAnyTemperature = computed(() => babies.statsTemperatures.length > 0)
const temperatureStats = computed(() =>
  summarizeTemperatureStats(
    filterByPeriod(babies.statsTemperatures, (t) => t.measured_at, period.value),
  ),
)

// Inicio del eje X de la gráfica: el del periodo, o la primera medición
// con "Todo".
const temperatureChartFrom = computed(
  () =>
    periodStart(period.value)?.toISOString() ??
    temperatureStats.value.readings[0]?.at ??
    new Date().toISOString(),
)

function formatTemperatureDate(at: string): string {
  return new Date(at).toLocaleString(dateLocale.value, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Vacunas: todo el historial (no depende del periodo), solo si están
// activadas para el bebé.
const vaccinationStats = computed(() =>
  summarizeVaccinationStats(babies.vaccinations, babies.checkups),
)

function formatShortDate(date: string): string {
  return parseDateOnly(date).toLocaleDateString(dateLocale.value, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

const periodDiaperChanges = computed(() =>
  filterByPeriod(babies.statsDiaperChanges, (c) => c.changed_at, period.value),
)

const sleepStats = computed(() => summarizeSleepStats(periodSleeps.value))
const feedStats = computed(() => summarizeFeedStats(periodFeeds.value))
const diaperStats = computed(() => summarizeDiaperStats(periodDiaperChanges.value))
const lastPoopAt = computed(() => findLastPoopAt(babies.statsDiaperChanges))

// Mismas cifras sobre el periodo inmediatamente anterior (los 7/30 días
// justo antes), solo para mostrar la diferencia bajo unas pocas fichas
// donde la evolución dice algo. `null` con "Todo".
const periodDeltas = computed(() => {
  if (period.value === 'all') return null
  const previous = {
    sleep: summarizeSleepStats(
      filterPreviousPeriod(babies.statsSleeps, (s) => s.started_at, period.value),
    ),
    feed: summarizeFeedStats(
      filterPreviousPeriod(babies.statsFeeds, (f) => f.started_at, period.value),
    ),
    diaper: summarizeDiaperStats(
      filterPreviousPeriod(babies.statsDiaperChanges, (c) => c.changed_at, period.value),
    ),
  }
  return summarizePeriodDeltas(
    { sleep: sleepStats.value, feed: feedStats.value, diaper: diaperStats.value },
    previous,
  )
})

// Sin color de "bien/mal" a propósito: más pañales o menos tomas no es
// bueno ni malo por sí solo, solo se indica hacia dónde va.
function formatMinutesDelta(minutes: number): string {
  const rounded = Math.round(minutes)
  if (rounded === 0) return t('stats.period.noChange')
  return `${rounded > 0 ? '+' : '−'}${formatMinutes(Math.abs(rounded))}`
}

function formatPerDayDelta(value: number): string {
  if (Math.abs(value) < 0.05) return t('stats.period.noChange')
  return `${value > 0 ? '+' : '−'}${formatDecimal(Math.abs(value))}`
}

const deltaSuffix = computed(() =>
  period.value === '30d' ? t('stats.period.vsPrevious30') : t('stats.period.vsPrevious7'),
)
const growthStats = computed(() => summarizeGrowthStats(babies.growthMeasurements))
const vitaminDStats = computed(() =>
  summarizeVitaminDStats(babies.vitaminDSchedule, babies.vitaminDAllDoses),
)

const weeklyTrend = computed(() =>
  summarizeWeeklyTrend(babies.statsSleeps, babies.statsFeeds, babies.statsDiaperChanges),
)
const activityHeatmap = computed(() =>
  summarizeActivityHeatmap(babies.statsSleeps, babies.statsFeeds, babies.statsDiaperChanges),
)

// Últimos 7 días de calendario, no la media del histórico - mismo
// componente que antes vivía en el Dashboard (WeeklySleep.vue),
// movido aquí por no aportar nada nuevo frente a "Tendencia semanal"
// de abajo mientras competía por espacio en la pantalla principal.
const dailySleep = computed(() => summarizeSleepByDay(babies.statsSleeps, 7))

// "6 ago" - corto a propósito, son muchas etiquetas seguidas en una
// fila con scroll horizontal, no una sola fecha destacada.
function weekLabel(weekStart: string): string {
  return new Date(`${weekStart}T00:00:00`).toLocaleDateString(dateLocale.value, {
    day: 'numeric',
    month: 'short',
  })
}

const sleepWeeklyPoints = computed(() =>
  weeklyTrend.value.map((w) => ({
    label: weekLabel(w.weekStart),
    value: w.sleepHours !== null ? Math.round(w.sleepHours * 10) / 10 : null,
  })),
)
const longestStretchWeeklyPoints = computed(() =>
  weeklyTrend.value.map((w) => ({ label: weekLabel(w.weekStart), value: w.longestStretchMinutes })),
)
const feedWeeklyPoints = computed(() =>
  weeklyTrend.value.map((w) => ({ label: weekLabel(w.weekStart), value: w.feedCount })),
)
const diaperWeeklyPoints = computed(() =>
  weeklyTrend.value.map((w) => ({ label: weekLabel(w.weekStart), value: w.diaperCount })),
)

function formatHours(value: number): string {
  return formatHoursShort(value)
}

const weekComparison = computed(() => summarizeWeekComparison(weeklyTrend.value))

function formatDelta(delta: number, decimals = 0): string {
  const rounded = Math.abs(delta) < 0.05 ? 0 : delta
  const sign = rounded > 0 ? '+' : ''
  return `${sign}${formatDecimal(rounded, decimals)}`
}

const comparisonTiles = computed(() => {
  const comparison = weekComparison.value
  if (!comparison) return []
  const tiles: { key: string; label: string; value: string; delta: number; colorClass: string }[] =
    []
  if (comparison.sleepHours && enabledCategories.value.includes('sleep')) {
    tiles.push({
      key: 'sleep',
      label: t('stats.sleep.title'),
      value: `${formatDelta(comparison.sleepHours.delta, 1)} h`,
      delta: comparison.sleepHours.delta,
      colorClass: 'text-sleep-ink',
    })
  }
  if (enabledCategories.value.includes('feed')) {
    tiles.push({
      key: 'feed',
      label: t('stats.feed.title'),
      value: formatDelta(comparison.feedCount.delta),
      delta: comparison.feedCount.delta,
      colorClass: 'text-feed-ink',
    })
  }
  if (enabledCategories.value.includes('diaper')) {
    tiles.push({
      key: 'diaper',
      label: t('stats.diaper.title'),
      value: formatDelta(comparison.diaperCount.delta),
      delta: comparison.diaperCount.delta,
      colorClass: 'text-diaper-ink',
    })
  }
  return tiles
})

// "1 h 5 min", "45 min" (lib/formatNumber.ts).
function formatMinutes(minutes: number): string {
  return formatDurationMinutes(minutes)
}

function formatCount(count: number): string {
  return String(Math.round(count))
}

function formatGain(value: number, decimals: number, unit: string): string {
  const sign = value > 0 ? '+' : ''
  return `${sign}${formatDecimal(value, decimals)} ${unit}`
}

// Qué parte de la barra de reparto día/noche pinta de color sólido -
// un entero 0-100 para usar directo en `width: X%`, con el propio
// reparto ya protegido de división por cero por el `v-if` del template
// (solo se pinta con `averageTotalSleepMinutes !== null`, que implica
// que ambas partes son números reales, aunque alguna sea 0).
const nightSleepSharePercent = computed(() => {
  const night = sleepStats.value.averageNightSleepMinutes ?? 0
  const total = sleepStats.value.averageTotalSleepMinutes ?? 0
  return total > 0 ? Math.round((night / total) * 100) : 100
})

// Referencias por edad (lib/sleepReference.ts): horas totales al día
// (NSF/AASM) y ventana de sueño orientativa, comparadas con la media
// del periodo. Edad a hoy - el periodo como mucho cubre unas semanas.
const sleepAgeMonths = computed(() => ageInMonths(babies.current?.birth_date))
const totalSleepRef = computed(() => totalSleepReference(sleepAgeMonths.value))
const wakeWindowRef = computed(() => wakeWindowReference(sleepAgeMonths.value))

const totalSleepVerdict = computed(() => {
  const total = sleepStats.value.averageTotalSleepMinutes
  if (total === null || !totalSleepRef.value) return null
  return compareToRange(total / 60, totalSleepRef.value)
})

const wakeWindowVerdict = computed(() => {
  const wake = sleepStats.value.averageWakeWindowMinutes
  if (wake === null || !wakeWindowRef.value) return null
  return compareToRange(wake, wakeWindowRef.value)
})

// Lo mismo para el PDF: el servidor solo valida y pinta.
const sleepReferenceExport = computed(() => {
  if (!totalSleepRef.value && !wakeWindowRef.value) return null
  return {
    total: totalSleepRef.value
      ? { ...totalSleepRef.value, verdict: totalSleepVerdict.value }
      : null,
    wake_window: wakeWindowRef.value
      ? { ...wakeWindowRef.value, verdict: wakeWindowVerdict.value }
      : null,
  }
})

// Traduce la desviación típica en minutos (un número que no dice nada
// por sí solo) a una lectura cualitativa - "qué tan regular es el
// horario", la pregunta real detrás del dato. Umbrales orientativos,
// no un estándar clínico: menos de media hora de variación entre
// tomas se lee como "muy regular", menos de una hora como "regular",
// más como "variable".
function formatRegularity(stdDevMinutes: number): string {
  if (stdDevMinutes < 30) return t('stats.regularity.veryRegular')
  if (stdDevMinutes < 60) return t('stats.regularity.regular')
  return t('stats.regularity.variable')
}

function formatLongestSleepDate(at: string): string {
  return new Date(at).toLocaleDateString(dateLocale.value, { day: 'numeric', month: 'long' })
}

// Mismo orden que ya usa la pastilla de la línea temporal (ver
// DashboardView.vue) y el propio selector de "+ Pañal" - 0 primero,
// "sin indicar" al final en vez de mezclado entre las tallas numéricas.
const DIAPER_SIZE_ORDER: (DiaperSize | 'unspecified')[] = [
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6+',
  'unspecified',
]

const diaperSizeRows = computed(() =>
  DIAPER_SIZE_ORDER.map((size) => ({ size, count: diaperStats.value.bySize[size] })).filter(
    (row) => row.count > 0,
  ),
)

function percent(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)}%` : '0%'
}

const POOP_COLOR_ORDER: (DiaperResidueColor | 'unspecified')[] = [
  'amarillo',
  'verde',
  'marron',
  'meconio',
  'unspecified',
]

const POOP_COLOR_LABEL_KEYS: Record<DiaperResidueColor | 'unspecified', string> = {
  amarillo: 'dashboard.diaperForm.yellow',
  verde: 'dashboard.diaperForm.green',
  marron: 'dashboard.diaperForm.brown',
  meconio: 'dashboard.diaperForm.meconium',
  unspecified: 'dashboard.diaperForm.colorUnspecified',
}

const poopColorRows = computed(() =>
  POOP_COLOR_ORDER.map((color) => ({
    color,
    count: diaperStats.value.poopColors[color],
    hex: color === 'unspecified' ? null : DIAPER_RESIDUE_COLOR_HEX[color],
  })).filter((row) => row.count > 0),
)

// "hace 3 horas", "hace 2 días" - en el idioma de la app, sin claves
// propias por unidad.
function formatSince(at: string): string {
  const minutes = Math.round((Date.now() - new Date(at).getTime()) / 60_000)
  const rtf = new Intl.RelativeTimeFormat(dateLocale.value, { numeric: 'auto' })
  if (minutes < 60) return rtf.format(-Math.max(minutes, 0), 'minute')
  if (minutes < 48 * 60) return rtf.format(-Math.round(minutes / 60), 'hour')
  return rtf.format(-Math.round(minutes / 1440), 'day')
}

// Driven by a table rather than three copy-pasted template blocks -
// weight/height/head only differ in unit, decimal precision, and which
// slice of `growthStats` they read.
const growthMetrics = computed(() => [
  {
    key: 'weight' as const,
    stat: growthStats.value.weightKg,
    unit: 'kg',
    decimals: 1,
    titleKey: 'stats.growth.weightTitle',
    reference: babies.growthReference?.weight ?? null,
  },
  {
    key: 'height' as const,
    stat: growthStats.value.heightCm,
    unit: 'cm',
    decimals: 0,
    titleKey: 'stats.growth.heightTitle',
    reference: babies.growthReference?.height ?? null,
  },
  {
    key: 'head' as const,
    stat: growthStats.value.headCircumferenceCm,
    unit: 'cm',
    decimals: 0,
    titleKey: 'stats.growth.headTitle',
    reference: babies.growthReference?.head_circumference ?? null,
  },
])

const hasAnyGrowthData = computed(() => growthMetrics.value.some((m) => m.stat.count > 0))

// --- Exportar PDF ---
// Igual que ContractionsView.vue: el store solo trae el Blob (auth por
// Bearer token, no cookies, así que un <a href> directo no valdría).

const exporting = ref(false)
const justExported = ref(false)
let justExportedTimer: ReturnType<typeof setTimeout> | undefined

const hasAnyStatsData = computed(
  () =>
    sleepStats.value.hasEnoughData ||
    feedStats.value.hasEnoughData ||
    diaperStats.value.hasEnoughData ||
    hasAnyGrowthData.value ||
    vitaminDStats.value.hasSchedule,
)

// Al pulsar descargar se elige entre el PDF completo (el de siempre,
// con el periodo elegido) y el "Resumen para la consulta": una página
// con los últimos 14 días fijos y un recuadro de preguntas para el
// pediatra, que se rellena aquí mismo.
const exportSheetOpen = ref(false)
const exportQuestions = ref('')
const exportQuestionsOpen = ref(false)

function openExportSheet() {
  feedback.tap()
  exportSheetOpen.value = true
}

function buildSummaryPayload() {
  const sleeps = filterByPeriod(babies.statsSleeps, (s) => s.started_at, SUMMARY_PERIOD)
  const feeds = filterByPeriod(babies.statsFeeds, (f) => f.started_at, SUMMARY_PERIOD)
  const changes = filterByPeriod(babies.statsDiaperChanges, (c) => c.changed_at, SUMMARY_PERIOD)
  const temperatures = filterByPeriod(
    babies.statsTemperatures,
    (t) => t.measured_at,
    SUMMARY_PERIOD,
  )
  return buildStatsExportPayload(
    summarizeSleepStats(sleeps),
    summarizeFeedStats(feeds),
    summarizeDiaperStats(changes),
    growthStats.value,
    {
      mode: 'summary',
      questions: exportQuestions.value.trim() || null,
      highTemperatures: temperatures
        .filter((t) => t.celsius >= FEVER_THRESHOLD_CELSIUS)
        .sort((a, b) => b.measured_at.localeCompare(a.measured_at))
        .slice(0, 10)
        .map((t) => ({ celsius: t.celsius, at: t.measured_at })),
      period: SUMMARY_PERIOD,
      lastPoopAt: lastPoopAt.value,
      temperature: hasAnyTemperature.value ? summarizeTemperatureStats(temperatures) : null,
      vaccinations: babies.current?.vaccinations_enabled ? vaccinationStats.value : null,
      vitaminD: vitaminDStats.value,
      dailySleep: dailySleep.value,
      sleepReference: sleepReferenceExport.value,
    },
  )
}

async function onExportPdf(mode: StatsExportMode) {
  exportSheetOpen.value = false
  // Dos eventos de sonido/vibración independientes, no v-press genérico:
  // "download" al pulsar (empieza a generarse), "downloadDone" cuando el
  // icono pasa a su tick de confirmación (ya está listo y descargado).
  feedback.download()
  exporting.value = true
  try {
    const payload =
      mode === 'summary'
        ? buildSummaryPayload()
        : buildStatsExportPayload(
            sleepStats.value,
            feedStats.value,
            diaperStats.value,
            growthStats.value,
            {
              period: period.value,
              lastPoopAt: lastPoopAt.value,
              periodDeltas: periodDeltas.value,
              temperature: hasAnyTemperature.value ? temperatureStats.value : null,
              vaccinations: babies.current?.vaccinations_enabled ? vaccinationStats.value : null,
              weekComparison: weekComparison.value,
              weeklyTrend: weeklyTrend.value,
              activityHeatmap: activityHeatmap.value,
              vitaminD: vitaminDStats.value,
              dailySleep: dailySleep.value,
              sleepReference: sleepReferenceExport.value,
            },
          )
    const blob = await babies.exportStatsPdf(payload)
    downloadBlob(blob, t(`stats.exportSheet.fileNames.${mode}`))
    justExported.value = true
    feedback.downloadDone()
    clearTimeout(justExportedTimer)
    justExportedTimer = setTimeout(() => {
      justExported.value = false
    }, 1400)
  } catch (error) {
    toast.show(requestErrorMessage(error, t('stats.exportError')), 'error')
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <main class="flex flex-1 flex-col gap-5 px-4 py-5 pb-10">
    <div class="flex items-center justify-between">
      <RouterLink
        :to="{ name: 'dashboard' }"
        class="grid h-9 w-9 shrink-0 place-items-center rounded-full text-text-muted transition-colors hover:text-text active:text-text"
        :aria-label="t('common.back')"
        @click="feedback.navBack()"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-5 w-5"
        >
          <path d="M19 12H5M12 19l-7-7 7-7" />
        </svg>
      </RouterLink>
      <h1 class="font-display text-lg font-bold">{{ t('stats.title') }}</h1>
      <button
        type="button"
        class="export-btn relative grid h-9 w-9 shrink-0 place-items-center rounded-full text-text-muted transition-colors hover:text-text active:text-text disabled:opacity-50"
        :class="[exporting && 'is-exporting', justExported && 'is-done']"
        :disabled="exporting || loading || !hasAnyStatsData"
        :aria-label="t('stats.export')"
        @click="openExportSheet"
      >
        <span class="export-ring" aria-hidden="true"></span>
        <svg
          v-if="!justExported"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-5 w-5"
        >
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <path d="M7 10l5 5 5-5M12 15V3" />
        </svg>
        <svg
          v-else
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="export-check h-5 w-5"
        >
          <path d="M5 13l4 4L19 7" />
        </svg>
      </button>
    </div>

    <div
      v-if="loading"
      role="status"
      class="flex flex-1 flex-col items-center justify-center gap-4 text-text-muted"
    >
      <AppMark full wiggle-toes beat-heart :size="72" />
      {{ t('common.loading') }}
    </div>

    <div
      v-if="!loading && loadFailed"
      role="alert"
      class="card flex flex-col items-center gap-3 p-4 text-center text-sm"
    >
      <p class="font-medium text-danger">
        {{ hasAnyStatsData ? t('stats.partialLoadError') : t('common.loadError') }}
      </p>
      <button type="button" class="btn-primary" @click="load">{{ t('common.retry') }}</button>
    </div>

    <template v-if="!loading && (!loadFailed || hasAnyStatsData)">
      <div>
        <SegmentedControl
          v-model="period"
          :options="periodOptions"
          :aria-label="t('stats.period.label')"
        />
        <p class="mt-1.5 text-center text-xs text-text-muted">{{ t('stats.period.hint') }}</p>
      </div>

      <!-- Tomas -->
      <section v-if="enabledCategories.includes('feed')" class="card flex flex-col gap-3 p-4">
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span class="h-4 w-1.5 shrink-0 rounded-full bg-feed"></span>
          {{ t('stats.feed.title') }}
        </h2>

        <template v-if="feedStats.hasEnoughData">
          <div class="grid grid-cols-2 gap-3">
            <div class="rounded-xl bg-surface-sunken p-3">
              <div class="text-xs text-text-muted">{{ t('stats.feed.pechoShareLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ percent(feedStats.byType.pecho, feedStats.total) }}
              </div>
            </div>
            <div class="rounded-xl bg-surface-sunken p-3">
              <div class="text-xs text-text-muted">{{ t('stats.feed.biberonShareLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ percent(feedStats.byType.biberon, feedStats.total) }}
              </div>
            </div>
            <div
              v-if="feedStats.averagePechoDurationMinutes !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.feed.pechoDurationLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatMinutes(feedStats.averagePechoDurationMinutes) }}
              </div>
            </div>
            <div
              v-if="feedStats.averageBottleAmountMl !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.feed.bottleAmountLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ Math.round(feedStats.averageBottleAmountMl) }} ml
              </div>
            </div>
            <div
              v-if="feedStats.averageGapMinutes !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.feed.gapLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatMinutes(feedStats.averageGapMinutes) }}
              </div>
            </div>
            <div v-if="feedStats.averagePerDay !== null" class="rounded-xl bg-surface-sunken p-3">
              <div class="text-xs text-text-muted">{{ t('stats.feed.perDayLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatDecimal(feedStats.averagePerDay) }}
              </div>
              <div
                v-if="periodDeltas?.feedsPerDay != null"
                class="text-[0.68rem] tabular-nums text-text-muted"
              >
                {{ formatPerDayDelta(periodDeltas.feedsPerDay) }} {{ deltaSuffix }}
              </div>
            </div>
            <div
              v-if="feedStats.gapStdDevMinutes !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.feed.regularityLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatRegularity(feedStats.gapStdDevMinutes) }}
              </div>
            </div>
          </div>
          <div
            v-if="feedStats.byType.pecho > 0"
            class="flex items-center justify-between rounded-xl bg-surface-sunken p-3 text-xs"
          >
            <span class="text-text-muted">{{ t('dashboard.feedForm.left') }}</span>
            <span class="font-bold tabular-nums">{{ feedStats.pechoSideCounts.izquierdo }}</span>
            <span class="text-text-muted">{{ t('dashboard.feedForm.right') }}</span>
            <span class="font-bold tabular-nums">{{ feedStats.pechoSideCounts.derecho }}</span>
            <span class="text-text-muted">{{ t('dashboard.feedForm.both') }}</span>
            <span class="font-bold tabular-nums">{{ feedStats.pechoSideCounts.ambos }}</span>
          </div>
          <div>
            <div class="mb-1 text-xs text-text-muted">{{ t('stats.feed.byHourLabel') }}</div>
            <HourBucketChart
              :buckets="feedStats.byHourBucket"
              category="feed"
              :format-value="formatCount"
            />
          </div>
        </template>
        <p v-else class="py-2 text-center text-sm text-text-muted">
          {{ t('stats.notEnoughData') }}
        </p>
      </section>

      <!-- Sueño -->
      <section v-if="enabledCategories.includes('sleep')" class="card flex flex-col gap-3 p-4">
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span class="h-4 w-1.5 shrink-0 rounded-full bg-sleep"></span>
          {{ t('stats.sleep.title') }}
        </h2>

        <template v-if="sleepStats.hasEnoughData">
          <div class="grid grid-cols-2 gap-3">
            <div
              v-if="sleepStats.averageLongestStretchMinutes !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.sleep.longestStretchLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatMinutes(sleepStats.averageLongestStretchMinutes) }}
              </div>
              <div
                v-if="periodDeltas?.longestStretchMinutes != null"
                class="text-[0.68rem] tabular-nums text-text-muted"
              >
                {{ formatMinutesDelta(periodDeltas.longestStretchMinutes) }} {{ deltaSuffix }}
              </div>
            </div>
            <div
              v-if="sleepStats.averageSleepsPerDay !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.sleep.sleepsPerDayLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatDecimal(sleepStats.averageSleepsPerDay) }}
              </div>
            </div>
            <div class="rounded-xl bg-surface-sunken p-3">
              <div class="text-xs text-text-muted">{{ t('stats.sleep.averageLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatMinutes(sleepStats.averageDurationMinutes ?? 0) }}
              </div>
            </div>
            <div
              v-if="sleepStats.averageWakeWindowMinutes !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.sleep.wakeWindowLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatMinutes(sleepStats.averageWakeWindowMinutes) }}
              </div>
              <div v-if="wakeWindowRef" class="mt-0.5 text-[0.68rem] text-text-muted">
                {{ t('stats.sleep.wakeWindowRef', { range: formatWakeRange(wakeWindowRef) }) }}
                <span v-if="wakeWindowVerdict" class="font-semibold">
                  · {{ t(`stats.sleep.verdict.${wakeWindowVerdict}`) }}
                </span>
              </div>
            </div>
          </div>

          <!-- Reparto día/noche: la pregunta real es "¿duerme lo que
               toca?", no solo a qué hora. -->
          <div
            v-if="sleepStats.averageTotalSleepMinutes !== null"
            class="rounded-xl bg-surface-sunken p-3"
          >
            <div class="mb-1.5 flex items-center justify-between">
              <span class="text-xs text-text-muted">{{ t('stats.sleep.dayNightLabel') }}</span>
              <span class="text-sm font-bold tabular-nums">
                {{ formatMinutes(sleepStats.averageTotalSleepMinutes) }}
                <span class="font-normal text-text-muted">{{ t('stats.sleep.dailyTotal') }}</span>
              </span>
            </div>
            <!-- Los minutos de cada parte van escritos justo debajo. -->
            <div class="flex h-2.5 overflow-hidden rounded-full bg-surface" aria-hidden="true">
              <span class="bg-sleep" :style="{ width: nightSleepSharePercent + '%' }"></span>
              <span
                class="bg-sleep/40"
                :style="{ width: 100 - nightSleepSharePercent + '%' }"
              ></span>
            </div>
            <div class="mt-1.5 flex items-center justify-between text-xs text-text-muted">
              <span
                >{{ t('stats.sleep.nightLabel') }} ·
                {{ formatMinutes(sleepStats.averageNightSleepMinutes ?? 0) }}</span
              >
              <span
                >{{ t('stats.sleep.dayLabel') }} ·
                {{ formatMinutes(sleepStats.averageDaySleepMinutes ?? 0) }}</span
              >
            </div>
            <p class="mt-1 text-[0.68rem] text-text-muted">{{ t('stats.sleep.nightRangeHint') }}</p>
            <p v-if="totalSleepRef" class="mt-1 text-[0.68rem] text-text-muted">
              {{
                t('stats.sleep.totalRef', {
                  min: totalSleepRef.min,
                  max: totalSleepRef.max,
                  source: t(`stats.sleep.refSource.${totalSleepRef.source}`),
                })
              }}
              <span v-if="totalSleepVerdict" class="font-semibold">
                · {{ t(`stats.sleep.verdict.${totalSleepVerdict}`) }}
              </span>
            </p>
            <p
              v-if="periodDeltas?.totalSleepMinutes != null"
              class="text-[0.68rem] tabular-nums text-text-muted"
            >
              {{ t('stats.sleep.dailyTotalDelta') }}
              {{ formatMinutesDelta(periodDeltas.totalSleepMinutes) }} {{ deltaSuffix }}
            </p>
          </div>
        </template>
        <p v-else class="py-2 text-center text-sm text-text-muted">
          {{ t('stats.notEnoughData') }}
        </p>

        <!-- Antes vivía en el Dashboard. Siempre los últimos 7 días de
             calendario, independiente del selector de periodo y de
             hasEnoughData. -->
        <WeeklySleep :sleeps="babies.statsSleeps" :date-locale="dateLocale" />

        <div v-if="sleepStats.hasEnoughData">
          <div class="mb-1 text-xs text-text-muted">{{ t('stats.sleep.byHourLabel') }}</div>
          <HourBucketChart
            :buckets="sleepStats.byHourBucket"
            category="sleep"
            :format-value="formatMinutes"
          />
        </div>

        <!-- Récord: aparece siempre que haya al menos un sueño
             completado, sin depender de hasEnoughData - es un dato
             puntual, no una media. -->
        <div
          v-if="sleepStats.longestSleep"
          class="flex items-center justify-between rounded-xl bg-surface-sunken p-3"
        >
          <div>
            <div class="text-xs text-text-muted">{{ t('stats.sleep.longestLabel') }}</div>
            <div class="text-xs text-text-muted">
              {{ formatLongestSleepDate(sleepStats.longestSleep.date) }}
            </div>
          </div>
          <div class="text-lg font-bold tabular-nums text-sleep-ink">
            {{ formatMinutes(sleepStats.longestSleep.minutes) }}
          </div>
        </div>
      </section>

      <!-- Pañales -->
      <section v-if="enabledCategories.includes('diaper')" class="card flex flex-col gap-3 p-4">
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span class="h-4 w-1.5 shrink-0 rounded-full bg-diaper"></span>
          {{ t('stats.diaper.title') }}
        </h2>

        <template v-if="diaperStats.hasEnoughData">
          <div class="grid grid-cols-2 gap-3">
            <div
              v-if="diaperStats.averagePeePerDay !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.diaper.peePerDayLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatDecimal(diaperStats.averagePeePerDay) }}
              </div>
              <div
                v-if="periodDeltas?.peePerDay != null"
                class="text-[0.68rem] tabular-nums text-text-muted"
              >
                {{ formatPerDayDelta(periodDeltas.peePerDay) }} {{ deltaSuffix }}
              </div>
            </div>
            <div
              v-if="diaperStats.averagePoopPerDay !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.diaper.poopPerDayLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatDecimal(diaperStats.averagePoopPerDay) }}
              </div>
              <div
                v-if="periodDeltas?.poopPerDay != null"
                class="text-[0.68rem] tabular-nums text-text-muted"
              >
                {{ formatPerDayDelta(periodDeltas.poopPerDay) }} {{ deltaSuffix }}
              </div>
            </div>
            <div v-if="diaperStats.averagePerDay !== null" class="rounded-xl bg-surface-sunken p-3">
              <div class="text-xs text-text-muted">{{ t('stats.diaper.perDayLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatDecimal(diaperStats.averagePerDay) }}
              </div>
            </div>
            <div
              v-if="diaperStats.averageGapMinutes !== null"
              class="rounded-xl bg-surface-sunken p-3"
            >
              <div class="text-xs text-text-muted">{{ t('stats.diaper.gapLabel') }}</div>
              <div class="text-lg font-bold tabular-nums">
                {{ formatMinutes(diaperStats.averageGapMinutes) }}
              </div>
            </div>
          </div>

          <div v-if="poopColorRows.length > 0">
            <div class="mb-1 text-xs text-text-muted">{{ t('stats.diaper.poopColorsLabel') }}</div>
            <div class="flex flex-wrap gap-2">
              <div
                v-for="row in poopColorRows"
                :key="row.color"
                class="flex items-center gap-1.5 rounded-full bg-surface-sunken px-3 py-1.5 text-xs font-semibold"
              >
                <span
                  v-if="row.hex"
                  class="h-3 w-3 shrink-0 rounded-full"
                  :style="{ backgroundColor: row.hex }"
                ></span>
                {{ t(POOP_COLOR_LABEL_KEYS[row.color]) }}
                <span class="text-text-muted">· {{ row.count }}</span>
              </div>
            </div>
          </div>

          <div v-if="diaperSizeRows.length > 0">
            <div class="mb-1 text-xs text-text-muted">{{ t('stats.diaper.bySizeLabel') }}</div>
            <div class="flex flex-wrap gap-2">
              <div
                v-for="row in diaperSizeRows"
                :key="row.size"
                class="rounded-full bg-surface-sunken px-3 py-1.5 text-xs font-semibold"
              >
                {{
                  row.size === 'unspecified'
                    ? t('dashboard.diaperForm.sizeUnspecified')
                    : t('dashboard.diaperForm.sizeBadge', { size: row.size })
                }}
                <span class="text-text-muted">· {{ row.count }}</span>
              </div>
            </div>
          </div>

          <div>
            <div class="mb-1 text-xs text-text-muted">{{ t('stats.diaper.byHourLabel') }}</div>
            <HourBucketChart
              :buckets="diaperStats.byHourBucket"
              category="diaper"
              :format-value="formatCount"
            />
          </div>
        </template>
        <p v-else class="py-2 text-center text-sm text-text-muted">
          {{ t('stats.notEnoughData') }}
        </p>

        <!-- Sobre todo el historial, no el periodo: "hace cuánto" es una
             pregunta sobre ahora (ver findLastPoopAt). -->
        <div
          v-if="lastPoopAt"
          class="flex items-center justify-between rounded-xl bg-surface-sunken p-3"
        >
          <div class="text-xs text-text-muted">{{ t('stats.diaper.lastPoopLabel') }}</div>
          <div class="text-lg font-bold tabular-nums text-diaper-ink">
            {{ formatSince(lastPoopAt) }}
          </div>
        </div>
      </section>

      <!-- Temperatura - solo si el bebé tiene alguna medición, se use o
           no el acceso "+ Temperatura" ahora mismo. -->
      <section v-if="hasAnyTemperature" class="card flex flex-col gap-3 p-4">
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span class="h-4 w-1.5 shrink-0 rounded-full bg-temperature"></span>
          {{ t('stats.temperature.title') }}
        </h2>
        <div v-if="temperatureStats.count > 0" class="grid grid-cols-2 gap-3">
          <div class="rounded-xl bg-surface-sunken p-3">
            <div class="text-xs text-text-muted">{{ t('stats.temperature.countLabel') }}</div>
            <div class="text-lg font-bold tabular-nums">{{ temperatureStats.count }}</div>
          </div>
          <div class="rounded-xl bg-surface-sunken p-3">
            <div class="text-xs text-text-muted">{{ t('stats.temperature.highLabel') }}</div>
            <div class="text-lg font-bold tabular-nums">{{ temperatureStats.highCount }}</div>
          </div>
          <div v-if="temperatureStats.max" class="rounded-xl bg-surface-sunken p-3">
            <div class="text-xs text-text-muted">{{ t('stats.temperature.maxLabel') }}</div>
            <div class="text-lg font-bold tabular-nums text-temperature-ink">
              {{ formatCelsius(temperatureStats.max.celsius, dateLocale) }}
            </div>
            <div class="text-[0.68rem] text-text-muted">
              {{ formatTemperatureDate(temperatureStats.max.at) }}
            </div>
          </div>
          <div v-if="temperatureStats.latest" class="rounded-xl bg-surface-sunken p-3">
            <div class="text-xs text-text-muted">{{ t('stats.temperature.latestLabel') }}</div>
            <div class="text-lg font-bold tabular-nums">
              {{ formatCelsius(temperatureStats.latest.celsius, dateLocale) }}
            </div>
            <div class="text-[0.68rem] text-text-muted">
              {{ formatTemperatureDate(temperatureStats.latest.at) }}
            </div>
          </div>
        </div>
        <p v-else class="py-2 text-center text-sm text-text-muted">
          {{ t('stats.temperature.noneInPeriod') }}
        </p>
        <div v-if="temperatureStats.count > 0">
          <div class="mb-1 text-xs text-text-muted">{{ t('stats.temperature.chartTitle') }}</div>
          <TemperaturePeriodChart
            :readings="temperatureStats.readings"
            :from="temperatureChartFrom"
            :date-locale="dateLocale"
          />
        </div>
      </section>

      <!-- Vacunas y revisiones -->
      <section v-if="babies.current?.vaccinations_enabled" class="card flex flex-col gap-3 p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="flex items-center gap-2 font-display text-sm font-bold">
            <span class="h-4 w-1.5 shrink-0 rounded-full bg-growth"></span>
            {{ t('vaccinations.title') }}
          </h2>
          <RouterLink
            :to="{ name: 'vaccinations' }"
            class="text-xs font-semibold text-brand-text underline"
            @click="feedback.nav()"
            >{{ t('stats.vaccinations.open') }}</RouterLink
          >
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="rounded-xl bg-surface-sunken p-3">
            <div class="text-xs text-text-muted">{{ t('stats.vaccinations.givenLabel') }}</div>
            <div class="text-lg font-bold tabular-nums">
              {{ vaccinationStats.given }}/{{ vaccinationStats.total }}
            </div>
            <div v-if="vaccinationStats.overdue > 0" class="text-[0.68rem] text-danger">
              {{ t('stats.vaccinations.overdue', vaccinationStats.overdue) }}
            </div>
          </div>
          <div v-if="vaccinationStats.upcomingList[0]" class="rounded-xl bg-surface-sunken p-3">
            <div class="text-xs text-text-muted">{{ t('stats.vaccinations.nextLabel') }}</div>
            <div class="text-sm font-bold break-words">
              {{ vaccinationStats.upcomingList[0].name }}
            </div>
            <div
              v-if="vaccinationStats.upcomingList[0].date"
              class="text-[0.68rem] tabular-nums text-text-muted"
            >
              {{ formatShortDate(vaccinationStats.upcomingList[0].date) }}
            </div>
          </div>
          <div
            v-if="vaccinationStats.nextCheckup"
            class="col-span-2 rounded-xl bg-surface-sunken p-3"
          >
            <div class="text-xs text-text-muted">
              {{ t('stats.vaccinations.nextCheckupLabel') }}
            </div>
            <div class="text-sm font-bold">
              {{ vaccinationStats.nextCheckup.reason || t('vaccinations.checkups.defaultReason') }}
            </div>
            <div class="text-[0.68rem] tabular-nums text-text-muted">
              {{ formatTemperatureDate(vaccinationStats.nextCheckup.at) }}
            </div>
          </div>
        </div>
      </section>

      <!-- Vitamina D - no depende de enabledCategories/ALL_CATEGORIES,
           no es un tipo de registro intercambiable con feed/sleep/
           diaper/growth, solo de si hay (o hubo) una pauta activada. -->
      <section v-if="vitaminDStats.hasSchedule" class="card flex flex-col gap-3 p-4">
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span class="h-4 w-1.5 shrink-0 rounded-full bg-warning"></span>
          {{ t('stats.vitaminD.title') }}
        </h2>
        <div class="rounded-xl bg-surface-sunken p-3">
          <div class="text-xs text-text-muted">{{ t('stats.vitaminD.givenLabel') }}</div>
          <div class="text-lg font-bold tabular-nums">
            {{ vitaminDStats.given }}/{{ vitaminDStats.totalDays }}
          </div>
        </div>
      </section>

      <!-- Crecimiento -->
      <section v-if="enabledCategories.includes('growth')" class="card flex flex-col gap-4 p-4">
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span class="h-4 w-1.5 shrink-0 rounded-full bg-growth"></span>
          {{ t('stats.growth.title') }}
        </h2>

        <template v-if="hasAnyGrowthData">
          <div v-for="metric in growthMetrics" :key="metric.key">
            <template v-if="metric.stat.count > 0">
              <div class="mb-1 flex items-center justify-between">
                <span class="text-xs text-text-muted">{{ t(metric.titleKey) }}</span>
                <span
                  v-if="metric.stat.latestPercentile !== null"
                  class="text-xs font-semibold text-growth-ink"
                >
                  {{
                    t('stats.growth.percentile', {
                      value: Math.round(metric.stat.latestPercentile),
                    })
                  }}
                </span>
              </div>

              <!-- Con las bandas de la OMS, hasta una sola medición
                   dice algo: dónde cae frente a la referencia. -->
              <template v-if="metric.stat.count > 1 || metric.reference">
                <GrowthLineChart
                  :points="metric.stat.points"
                  :unit="metric.unit"
                  :decimals="metric.decimals"
                  :date-locale="dateLocale"
                  :reference="metric.reference"
                  :birth-date="babies.current?.birth_date ?? null"
                />
                <div class="mt-1 flex items-baseline justify-between">
                  <span class="text-lg font-bold tabular-nums">
                    {{
                      metric.stat.latestValue === null || metric.stat.latestValue === undefined
                        ? ''
                        : formatDecimal(metric.stat.latestValue, metric.decimals)
                    }}
                    {{ metric.unit }}
                  </span>
                  <span
                    v-if="metric.stat.gained !== null"
                    class="text-xs font-semibold tabular-nums text-text-muted"
                  >
                    {{ formatGain(metric.stat.gained, metric.decimals, metric.unit) }}
                    {{ t('stats.growth.sinceFirst') }}
                  </span>
                </div>
                <div
                  v-if="metric.stat.weeklyRate !== null"
                  class="mt-0.5 text-right text-xs text-text-muted"
                >
                  {{ formatGain(metric.stat.weeklyRate, metric.decimals, metric.unit) }}
                  {{ t('stats.growth.perWeek') }}
                </div>
              </template>
              <div v-else class="text-lg font-bold tabular-nums">
                {{
                  metric.stat.latestValue === null || metric.stat.latestValue === undefined
                    ? ''
                    : formatDecimal(metric.stat.latestValue, metric.decimals)
                }}
                {{ metric.unit }}
              </div>
            </template>
          </div>
          <p v-if="babies.growthReference" class="-mt-2 text-[0.68rem] text-text-muted">
            {{ t('stats.growth.referenceLegend') }}
          </p>
        </template>
        <p v-else class="py-2 text-center text-sm text-text-muted">
          {{ t('stats.growth.empty') }}
        </p>
      </section>

      <!-- Tendencia semanal - "¿mejora o empeora el patrón?", no solo
           una media puntual. Sin umbral de datos mínimos (como
           Crecimiento): una semana con poco dato se ve más vacía en el
           propio gráfico, eso ya es información. -->
      <section
        v-if="
          enabledCategories.includes('sleep') ||
          enabledCategories.includes('feed') ||
          enabledCategories.includes('diaper')
        "
        class="card flex flex-col gap-4 p-4"
      >
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span
            class="h-4 w-1.5 shrink-0 rounded-full"
            style="background: linear-gradient(180deg, var(--brand), var(--brand-teal))"
          ></span>
          {{ t('stats.trend.title') }}
        </h2>

        <!-- Rejilla de columnas iguales con `min-w-0` (no un flex con
             `flex-1`): con rótulos largos sin espacios ("Pañales/semana")
             el ancho mínimo de cada tarjeta empujaba la fila fuera del
             bloque en pantallas estrechas. Rótulos cortos, misma forma
             que el resto de tarjetas de Estadísticas. -->
        <template v-if="weekComparison && comparisonTiles.length > 0">
          <div
            class="grid gap-3"
            :style="{ gridTemplateColumns: `repeat(${comparisonTiles.length}, minmax(0, 1fr))` }"
          >
            <div
              v-for="tile in comparisonTiles"
              :key="tile.key"
              class="min-w-0 rounded-xl bg-surface-sunken p-3"
            >
              <div class="truncate text-xs text-text-muted">{{ tile.label }}</div>
              <div
                class="text-lg font-bold tabular-nums"
                :class="tile.delta >= 0 ? tile.colorClass : 'text-text-muted'"
              >
                {{ tile.value }}
              </div>
            </div>
          </div>
          <p class="-mt-1 text-xs text-text-muted">
            {{ t('stats.trend.comparisonHint') }}
          </p>
        </template>

        <div v-if="enabledCategories.includes('sleep')">
          <div class="mb-1 text-xs text-text-muted">{{ t('stats.trend.sleepLabel') }}</div>
          <WeeklyTrendChart
            :points="sleepWeeklyPoints"
            category="sleep"
            :format-value="formatHours"
          />
        </div>
        <!-- "¿Empieza a dormir del tirón?" - el tramo más largo de cada
             día, de media por semana. -->
        <div v-if="enabledCategories.includes('sleep')">
          <div class="mb-1 text-xs text-text-muted">
            {{ t('stats.trend.longestStretchLabel') }}
          </div>
          <WeeklyTrendChart
            :points="longestStretchWeeklyPoints"
            category="sleep"
            :format-value="formatMinutes"
          />
        </div>
        <div v-if="enabledCategories.includes('feed')">
          <div class="mb-1 text-xs text-text-muted">{{ t('stats.trend.feedLabel') }}</div>
          <WeeklyTrendChart
            :points="feedWeeklyPoints"
            category="feed"
            :format-value="formatCount"
          />
        </div>
        <div v-if="enabledCategories.includes('diaper')">
          <div class="mb-1 text-xs text-text-muted">{{ t('stats.trend.diaperLabel') }}</div>
          <WeeklyTrendChart
            :points="diaperWeeklyPoints"
            category="diaper"
            :format-value="formatCount"
          />
        </div>
      </section>

      <!-- Mapa de actividad - cuándo pasan cosas de verdad, por día de
           la semana y hora, más fino que las 4 franjas de 6h de cada
           bloque. -->
      <section
        v-if="
          enabledCategories.includes('sleep') ||
          enabledCategories.includes('feed') ||
          enabledCategories.includes('diaper')
        "
        class="card flex flex-col gap-3 p-4"
      >
        <h2 class="flex items-center gap-2 font-display text-sm font-bold">
          <span
            class="h-4 w-1.5 shrink-0 rounded-full"
            style="background: linear-gradient(180deg, var(--brand), var(--brand-teal))"
          ></span>
          {{ t('stats.heatmap.title') }}
        </h2>
        <p class="-mt-2 text-xs text-text-muted">{{ t('stats.heatmap.subtitle') }}</p>
        <ActivityHeatmap :cells="activityHeatmap" :date-locale="dateLocale" />
      </section>
    </template>

    <!-- Elegir qué PDF descargar -->
    <BottomSheet v-model:open="exportSheetOpen">
      <h3 class="mb-4 font-display text-base font-bold">{{ t('stats.exportSheet.title') }}</h3>
      <!-- Dos filas con la misma forma: para quién es, qué lleva y su propio
           botón. Lo único opcional (las preguntas) va plegado en la segunda. -->
      <div class="flex flex-col gap-3">
        <section class="flex flex-col gap-3 rounded-xl bg-surface-sunken p-3">
          <div>
            <div class="text-xs font-semibold uppercase tracking-wide text-text-muted">
              {{ t('stats.exportSheet.forYou') }}
            </div>
            <div class="text-sm font-semibold">{{ t('stats.exportSheet.fullTitle') }}</div>
            <div class="text-xs text-text-muted">{{ t('stats.exportSheet.fullBody') }}</div>
          </div>
          <button v-press type="button" class="btn-primary" @click="onExportPdf('full')">
            {{ t('stats.exportSheet.download') }}
          </button>
        </section>

        <section class="flex flex-col gap-3 rounded-xl bg-surface-sunken p-3">
          <div>
            <div class="text-xs font-semibold uppercase tracking-wide text-text-muted">
              {{ t('stats.exportSheet.forPaediatrician') }}
            </div>
            <div class="text-sm font-semibold">{{ t('stats.exportSheet.summaryTitle') }}</div>
            <div class="text-xs text-text-muted">{{ t('stats.exportSheet.summaryBody') }}</div>
          </div>
          <button
            v-if="!exportQuestionsOpen && !exportQuestions"
            type="button"
            class="self-start text-xs font-semibold text-brand-text"
            aria-expanded="false"
            @click="exportQuestionsOpen = true"
          >
            + {{ t('stats.exportSheet.addQuestions') }}
          </button>
          <div v-else>
            <label for="export-questions" class="field-label">{{
              t('stats.exportSheet.questions')
            }}</label>
            <textarea
              id="export-questions"
              v-model="exportQuestions"
              rows="3"
              maxlength="1000"
              :placeholder="t('stats.exportSheet.questionsPlaceholder')"
              class="field-input w-full min-w-0"
            ></textarea>
          </div>
          <button v-press type="button" class="btn-primary" @click="onExportPdf('summary')">
            {{ t('stats.exportSheet.download') }}
          </button>
        </section>
      </div>
    </BottomSheet>
  </main>
</template>

<style scoped>
.export-ring {
  position: absolute;
  inset: -1.5px;
  border-radius: 999px;
  border: 2px solid transparent;
  border-top-color: var(--brand-teal);
  opacity: 0;
  pointer-events: none;
}

.export-btn.is-exporting .export-ring {
  opacity: 1;
  animation: export-ring-spin 0.7s linear infinite;
}

@keyframes export-ring-spin {
  to {
    transform: rotate(360deg);
  }
}

.export-btn.is-done {
  color: var(--diaper);
}

.export-check {
  stroke-dasharray: 20;
  stroke-dashoffset: 20;
  animation: export-check-draw 0.35s ease forwards;
}

@keyframes export-check-draw {
  to {
    stroke-dashoffset: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .export-btn.is-exporting .export-ring {
    animation: none;
    opacity: 0;
  }

  .export-check {
    animation: none;
    stroke-dashoffset: 0;
  }
}
</style>
