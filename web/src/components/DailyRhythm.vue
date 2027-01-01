<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TimelineEntry } from '@/stores/babies'
import type { Category } from '@/lib/category'
import { parseDateOnly, formatWeekdayDateLabel, todayDateOnlyString } from '@/lib/localDate'
import { useFeedback } from '@/composables/useFeedback'

const props = defineProps<{
  timeline: TimelineEntry[]
  dateLocale?: string
  enabledCategories: Category[]
  /** "YYYY-MM-DD", local calendar day being shown - the day navigator
   * in DashboardView.vue owns this, not the component itself, so a
   * baby switch or page reload can reset it back to today from one
   * place. */
  day: string
  isToday: boolean
  /** True once `day` has reached the baby's own birth date - there's
   * nothing to browse further back than that, so "anterior" disables
   * here same as "siguiente" already does once `day` reaches today. */
  isBirthDay: boolean
  /** "YYYY-MM-DD" del primer día al que se puede ir (el nacimiento); sin él, sin tope. */
  minDay?: string
  /** Qué decir en lugar de "no hay nada registrado" (el día aún no se ha cargado). */
  emptyText?: string
}>()

const emit = defineEmits<{ prev: []; next: []; select: [day: string] }>()

const { t } = useI18n()
const feedback = useFeedback()

interface RhythmTick {
  left: number
  time: string
  /** Position in chronological order among every mark on the bar (not
   * just its own category) - drives the stagger delay so marks pop in
   * left-to-right regardless of which of the 3 v-for loops they're in. */
  order: number
}

interface RhythmSegment {
  left: number
  width: number
  time: string
  order: number
}

interface RhythmData {
  feedTicks: RhythmTick[]
  /** Tomas con duración (pecho con hora de fin): de su inicio a su fin, como
   * los sueños. Las que no la tienen (biberón, sólido, "sin indicar") siguen
   * siendo una marca en `feedTicks`. */
  feedSegments: RhythmSegment[]
  diaperTicks: RhythmTick[]
  sleepSegments: RhythmSegment[]
  hasData: boolean
  /** Dónde cae "ahora" en la barra; `null` si no se está viendo hoy. */
  nowLeft: number | null
}

// Reloj de la barra: mueve la marca de "ahora" y alarga el sueño en curso sin
// esperar a otro cambio. Cada minuto basta (un minuto son 0,07 % del ancho).
const clock = ref(Date.now())
const clockTimer = setInterval(() => (clock.value = Date.now()), 60_000)
onUnmounted(() => clearInterval(clockTimer))

const dayLabel = computed(() => formatWeekdayDateLabel(parseDateOnly(props.day), props.dateLocale))

const title = computed(() => (props.isToday ? t('dashboard.rhythm.title') : dayLabel.value))

// Tracks which way the caregiver just navigated, purely to pick which
// direction the day label slides - set synchronously on click, read by
// the <Transition> below. `props.day` itself changes a moment later
// (DashboardView.vue updates it before/without waiting on the refetch
// for a non-today day), which is what actually triggers the
// transition via the `:key` on the label.
const direction = ref<1 | -1>(1)

function onPrev() {
  feedback.tap()
  direction.value = -1
  emit('prev')
}

function onNext() {
  feedback.tap()
  direction.value = 1
  emit('next')
}

// Selector de fecha: el título es un botón que abre el calendario del navegador
// (el mismo `<input type="date">` que el resto de la app), para ir a cualquier día
// sin pulsar la flecha decenas de veces. El input va encima, transparente: en el
// móvil el toque lo abre solo, y `showPicker()` cubre el escritorio.
const dayInput = ref<HTMLInputElement | null>(null)

// En el móvil el toque ya abre el calendario; en el escritorio hay que pedirlo. Solo
// se pide donde hay ratón (puntero fino) para no abrirlo dos veces.
function openPicker() {
  const input = dayInput.value
  if (!input || typeof input.showPicker !== 'function') return
  if (typeof window.matchMedia === 'function' && !window.matchMedia('(pointer: fine)').matches)
    return

  try {
    input.showPicker()
  } catch {
    // Ya abierto o sin permiso (InvalidStateError/NotAllowedError): el toque basta.
  }
}

// Fecha máxima del selector, ligada al reloj de la barra para que pase a ser "hoy" de
// verdad después de medianoche con la app abierta.
const maxDay = computed(() => {
  void clock.value
  return todayDateOnlyString()
})

function onPickDay(event: Event) {
  const input = event.target as HTMLInputElement
  const picked = input.value
  const today = todayDateOnlyString()

  // Vacío (se borró), el mismo día, o fuera del rango navegable: no se hace nada, y el
  // input vuelve a mostrar el día de la pantalla (Vue no lo repinta si `day` no cambia).
  if (
    !picked ||
    picked === props.day ||
    picked > today ||
    (props.minDay && picked < props.minDay)
  ) {
    input.value = props.day
    return
  }

  feedback.tap()
  direction.value = picked > props.day ? 1 : -1
  emit('select', picked)
}

// The shown day, not always today - browsing to a previous day (see
// DashboardView.vue's day navigator) reuses this exact same clamping
// logic unchanged, just against a different [start, end) window. An
// ongoing sleep still clips against the real "now" as its fallback
// end, same as before; `toPercent`'s own clamp already keeps that
// inside the shown day's bounds regardless of which day that is.
const rhythm = computed<RhythmData>(() => {
  const now = new Date(clock.value)
  const start = parseDateOnly(props.day)
  const end = new Date(start)
  end.setHours(23, 59, 59, 999)

  const toPercent = (date: Date): number => {
    const clamped = Math.min(end.getTime(), Math.max(start.getTime(), date.getTime()))
    // El día real (23/25 h en los cambios de hora), no 24 h fijas.
    return ((clamped - start.getTime()) / (end.getTime() + 1 - start.getTime())) * 100
  }

  const toTime = (date: Date): string =>
    date.toLocaleTimeString(props.dateLocale, { hour: '2-digit', minute: '2-digit' })

  const feedTicks: Omit<RhythmTick, 'order'>[] = []
  const feedSegments: Omit<RhythmSegment, 'order'>[] = []
  const diaperTicks: Omit<RhythmTick, 'order'>[] = []
  const sleepSegments: Omit<RhythmSegment, 'order'>[] = []

  for (const entry of props.timeline) {
    if (entry.type === 'feed') {
      if (!props.enabledCategories.includes('feed')) continue
      const at = new Date(entry.data.started_at)
      if (entry.data.ended_at) {
        const feedEnd = new Date(entry.data.ended_at)
        if (feedEnd < start || at > end) continue
        const left = toPercent(at)
        feedSegments.push({
          left,
          width: toPercent(feedEnd) - left,
          time: `${toTime(at)}–${toTime(feedEnd)}`,
        })
      } else if (at >= start && at <= end) {
        feedTicks.push({ left: toPercent(at), time: toTime(at) })
      }
    } else if (entry.type === 'diaper_change') {
      if (!props.enabledCategories.includes('diaper')) continue
      const at = new Date(entry.data.changed_at)
      if (at >= start && at <= end) diaperTicks.push({ left: toPercent(at), time: toTime(at) })
    } else if (entry.type === 'sleep') {
      if (!props.enabledCategories.includes('sleep')) continue
      const segStart = new Date(entry.data.started_at)
      const segEnd = entry.data.ended_at ? new Date(entry.data.ended_at) : now
      if (segEnd < start || segStart > end) continue

      const left = toPercent(segStart)
      // A nap logged as a single instant would otherwise render as a
      // zero-width, invisible sliver - 1% keeps it visible as a mark.
      const width = Math.max(1, toPercent(segEnd) - left)
      const time = entry.data.ended_at ? `${toTime(segStart)}–${toTime(segEnd)}` : toTime(segStart)
      sleepSegments.push({ left, width, time })
    }
  }

  // Every mark's `left`, across all 3 categories, ranked together so
  // the stagger below reads left-to-right on the bar itself rather than
  // "all feeds, then all diapers, then all naps".
  const allLefts = [...feedTicks, ...feedSegments, ...diaperTicks, ...sleepSegments]
    .map((m) => m.left)
    .sort((a, b) => a - b)
  const orderOf = (left: number) => allLefts.indexOf(left)

  return {
    feedTicks: feedTicks.map((m) => ({ ...m, order: orderOf(m.left) })),
    feedSegments: feedSegments.map((m) => ({ ...m, order: orderOf(m.left) })),
    diaperTicks: diaperTicks.map((m) => ({ ...m, order: orderOf(m.left) })),
    sleepSegments: sleepSegments.map((m) => ({ ...m, order: orderOf(m.left) })),
    hasData: allLefts.length > 0,
    nowLeft: props.isToday ? toPercent(now) : null,
  }
})

// Horas del eje; la que cae a menos de 8 % de "ahora" se oculta (su etiqueta
// ocupa la misma fila, debajo de la barra).
const hourMarks = computed(() =>
  [
    { label: '0h', at: 0, class: 'left-0' },
    { label: '6h', at: 25, class: 'left-1/4 -translate-x-1/2' },
    { label: '12h', at: 50, class: 'left-1/2 -translate-x-1/2' },
    { label: '18h', at: 75, class: 'left-3/4 -translate-x-1/2' },
    { label: '24h', at: 100, class: 'right-0' },
  ].map((mark) => ({
    ...mark,
    hidden: rhythm.value.nowLeft !== null && Math.abs(mark.at - rhythm.value.nowLeft) < 8,
  })),
)

// The exact time behind each mark used to live only in a `title`
// attribute - a hover-only native tooltip, unreachable by touch on the
// mobile-first majority of use. Marks are real `<button>`s now, and
// tapping one opens this same info in a small bubble instead; tapping
// the same mark again, a different mark, or anywhere else on the bar
// closes it. `left` is clamped away from the bar's own edges so the
// bubble never renders clipped by the card.
interface ActiveTick {
  label: string
  time: string
  left: number
}

const activeTick = ref<ActiveTick | null>(null)

function toggleTick(next: ActiveTick) {
  activeTick.value =
    activeTick.value?.label === next.label && activeTick.value.time === next.time
      ? null
      : { ...next, left: Math.min(92, Math.max(8, next.left)) }
}

watch(
  () => props.day,
  () => {
    activeTick.value = null
  },
)
</script>

<template>
  <section class="card p-4">
    <div class="mb-1 flex items-center justify-between gap-2">
      <button
        type="button"
        :disabled="isBirthDay"
        class="tap-area grid h-7 w-7 shrink-0 place-items-center rounded-full text-text-muted [--tap-extra:8px] transition-colors hover:text-text active:text-text disabled:opacity-30"
        :aria-label="t('dashboard.rhythm.prevDay')"
        @click="onPrev"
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
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>
      <h2
        class="group relative h-8 min-w-0 flex-1 overflow-hidden rounded-lg font-display text-sm font-bold focus-within:ring-2 focus-within:ring-brand"
      >
        <Transition :name="direction === 1 ? 'day-forward' : 'day-back'">
          <span :key="title" class="absolute inset-0 flex items-center justify-center gap-1.5 px-1">
            <span class="truncate">{{ title }}</span>
            <!-- Avisa de que el título abre un calendario (el input transparente de
                 abajo): sin esto parecía texto normal. -->
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="h-3.5 w-3.5 shrink-0 text-text-muted transition-colors group-hover:text-text group-active:text-text"
              aria-hidden="true"
              data-testid="rhythm-day-picker-icon"
            >
              <rect x="3" y="4.5" width="18" height="16.5" rx="3" />
              <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
            </svg>
          </span>
        </Transition>
        <input
          ref="dayInput"
          type="date"
          data-testid="rhythm-day-picker"
          class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          :value="day"
          :min="minDay"
          :max="maxDay"
          :aria-label="t('dashboard.rhythm.pickDay')"
          @click="openPicker"
          @change="onPickDay"
        />
      </h2>
      <button
        type="button"
        :disabled="isToday"
        class="tap-area grid h-7 w-7 shrink-0 place-items-center rounded-full text-text-muted [--tap-extra:8px] transition-colors hover:text-text active:text-text disabled:opacity-30"
        :aria-label="t('dashboard.rhythm.nextDay')"
        @click="onNext"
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
          <path d="M9 18l6-6-6-6" />
        </svg>
      </button>
    </div>

    <template v-if="rhythm.hasData">
      <div
        :key="day"
        class="relative my-3.5 h-7 rounded-full bg-surface-sunken"
        @click="activeTick = null"
      >
        <button
          v-for="(seg, i) in rhythm.sleepSegments"
          :key="`sleep-${i}`"
          type="button"
          :title="`${t('dashboard.rhythm.sleep')} ${seg.time}`"
          :aria-label="`${t('dashboard.rhythm.sleep')} ${seg.time}`"
          class="mark-pop absolute top-[3px] bottom-[3px] rounded-full bg-sleep opacity-90 transition-[opacity,transform] duration-150 hover:z-10 hover:scale-y-125 hover:opacity-100 active:z-10 active:scale-y-125 active:opacity-100"
          :style="{
            left: `${seg.left}%`,
            width: `${seg.width}%`,
            animationDelay: `${seg.order * 45}ms`,
          }"
          @click.stop="
            toggleTick({ label: t('dashboard.rhythm.sleep'), time: seg.time, left: seg.left })
          "
        ></button>
        <!-- Toma con duración: un tramo como el sueño. Un mínimo de 5 px, el mismo
             ancho que la marca de una toma sin duración: una de 10 minutos son
             0,7 % del día y, a su tamaño real, quedaba más fina que esa marca. -->
        <button
          v-for="(seg, i) in rhythm.feedSegments"
          :key="`feed-seg-${i}`"
          type="button"
          :title="`${t('dashboard.rhythm.feed')} ${seg.time}`"
          :aria-label="`${t('dashboard.rhythm.feed')} ${seg.time}`"
          class="mark-pop absolute top-[3px] bottom-[3px] min-w-[5px] rounded-full bg-feed transition-transform duration-150 hover:z-10 hover:scale-y-125 active:z-10 active:scale-y-125"
          :style="{
            left: `${seg.left}%`,
            width: `${seg.width}%`,
            animationDelay: `${seg.order * 45}ms`,
          }"
          @click.stop="
            toggleTick({ label: t('dashboard.rhythm.feed'), time: seg.time, left: seg.left })
          "
        ></button>
        <button
          v-for="(tick, i) in rhythm.feedTicks"
          :key="`feed-${i}`"
          type="button"
          :title="`${t('dashboard.rhythm.feed')} ${tick.time}`"
          :aria-label="`${t('dashboard.rhythm.feed')} ${tick.time}`"
          class="mark-pop absolute top-[3px] bottom-[3px] w-[5px] -translate-x-1/2 rounded-full bg-feed transition-transform duration-150 hover:z-10 hover:scale-125 active:z-10 active:scale-125"
          :style="{ left: `${tick.left}%`, animationDelay: `${tick.order * 45}ms` }"
          @click.stop="
            toggleTick({ label: t('dashboard.rhythm.feed'), time: tick.time, left: tick.left })
          "
        ></button>
        <button
          v-for="(tick, i) in rhythm.diaperTicks"
          :key="`diaper-${i}`"
          type="button"
          :title="`${t('dashboard.rhythm.diaper')} ${tick.time}`"
          :aria-label="`${t('dashboard.rhythm.diaper')} ${tick.time}`"
          class="mark-pop absolute top-[3px] bottom-[3px] w-[5px] -translate-x-1/2 rounded-full bg-diaper transition-transform duration-150 hover:z-10 hover:scale-125 active:z-10 active:scale-125"
          :style="{ left: `${tick.left}%`, animationDelay: `${tick.order * 45}ms` }"
          @click.stop="
            toggleTick({ label: t('dashboard.rhythm.diaper'), time: tick.time, left: tick.left })
          "
        ></button>

        <!-- "Ahora": separa lo que ya ha pasado de lo que queda del día. Solo hoy. -->
        <div
          v-if="rhythm.nowLeft !== null"
          class="pointer-events-none absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-text"
          :style="{ left: `${rhythm.nowLeft}%` }"
          data-testid="rhythm-now"
        ></div>

        <div
          v-if="activeTick"
          class="pointer-events-none absolute -top-8 -translate-x-1/2 rounded-full bg-text px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-bg shadow-md"
          :style="{ left: `${activeTick.left}%` }"
        >
          {{ activeTick.label }} {{ activeTick.time }}
        </div>
      </div>
      <!-- Horas bajo la barra, y "ahora" en la misma fila, justo bajo su marca. La
           hora que quedaría pegada a "ahora" se oculta para que no se monten. -->
      <div class="relative mb-2.5 h-4 text-xs tabular-nums text-text-muted">
        <span
          v-for="hourMark in hourMarks"
          v-show="!hourMark.hidden"
          :key="hourMark.label"
          class="absolute"
          :class="hourMark.class"
          >{{ hourMark.label }}</span
        >
        <span
          v-if="rhythm.nowLeft !== null"
          class="absolute -translate-x-1/2 font-bold whitespace-nowrap text-text"
          :style="{ left: `${Math.min(96, Math.max(4, rhythm.nowLeft))}%` }"
          data-testid="rhythm-now-label"
          >{{ t('dashboard.rhythm.now') }}</span
        >
      </div>
      <div class="flex flex-wrap gap-3 text-xs text-text-muted">
        <span v-if="enabledCategories.includes('feed')" class="flex items-center gap-1.5"
          ><span class="h-2 w-2 rounded-full bg-feed"></span>{{ t('dashboard.rhythm.feed') }}</span
        >
        <span v-if="enabledCategories.includes('sleep')" class="flex items-center gap-1.5"
          ><span class="h-2 w-2 rounded-full bg-sleep"></span
          >{{ t('dashboard.rhythm.sleep') }}</span
        >
        <span v-if="enabledCategories.includes('diaper')" class="flex items-center gap-1.5"
          ><span class="h-2 w-2 rounded-full bg-diaper"></span
          >{{ t('dashboard.rhythm.diaper') }}</span
        >
      </div>
    </template>
    <p v-else class="py-2 text-center text-sm text-text-muted">
      {{
        emptyText ?? (isToday ? t('dashboard.rhythm.empty') : t('dashboard.rhythm.emptyOtherDay'))
      }}
    </p>
  </section>
</template>

<style scoped>
/* Marks pop in left-to-right (see `order` in the script) instead of
   all appearing at once - both on the very first load and again each
   time the day changes, since the track's own `:key="day"` remounts
   every mark and restarts this `animation` (a `transition` wouldn't
   replay on remount the same way; an animation naturally does). */
.mark-pop {
  animation: mark-pop-in 0.3s cubic-bezier(0.34, 1.56, 0.64, 1) backwards;
}

@keyframes mark-pop-in {
  from {
    opacity: 0;
    transform: scale(0);
  }
}

.day-forward-enter-active,
.day-forward-leave-active,
.day-back-enter-active,
.day-back-leave-active {
  transition:
    transform 0.28s ease,
    opacity 0.28s ease;
}

.day-forward-enter-from {
  transform: translateX(100%);
  opacity: 0;
}

.day-forward-leave-to {
  transform: translateX(-100%);
  opacity: 0;
}

.day-back-enter-from {
  transform: translateX(-100%);
  opacity: 0;
}

.day-back-leave-to {
  transform: translateX(100%);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .mark-pop {
    animation: none;
  }

  .day-forward-enter-active,
  .day-forward-leave-active,
  .day-back-enter-active,
  .day-back-leave-active {
    transition: opacity 0.15s ease;
  }

  .day-forward-enter-from,
  .day-forward-leave-to,
  .day-back-enter-from,
  .day-back-leave-to {
    transform: none;
  }
}
</style>
