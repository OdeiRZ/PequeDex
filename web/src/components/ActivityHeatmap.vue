<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { HeatmapCell } from '@/lib/stats'

const props = defineProps<{
  cells: HeatmapCell[]
  dateLocale?: string
}>()

const { t } = useI18n()

const hasData = computed(() => props.cells.some((c) => c.count > 0))
const maxCount = computed(() => Math.max(1, ...props.cells.map((c) => c.count)))

// 2024-01-01 es un lunes real (no una fecha cualquiera) - se usa solo
// como ancla para sacar el nombre corto del día vía Intl, nunca se
// muestra el año ni se interpreta como una fecha real.
function dayLabel(dayOfWeek: number): string {
  const date = new Date(2024, 0, 1 + dayOfWeek)
  return date.toLocaleDateString(props.dateLocale, { weekday: 'narrow' })
}

function cellsForDay(dayOfWeek: number): HeatmapCell[] {
  return props.cells
    .filter((c) => c.dayOfWeek === dayOfWeek)
    .slice()
    .sort((a, b) => a.hour - b.hour)
}

// 12 % como mínimo para que una celda con actividad real, pero muy por debajo del máximo,
// no se confunda con una vacía. Se mezcla el color del fondo, no la opacidad del botón:
// así el foco y la selección se ven también en las celdas vacías.
function cellColor(count: number): string {
  const share = count === 0 ? 0 : 12 + (count / maxCount.value) * 88
  return `color-mix(in srgb, var(--color-feed) ${Math.round(share)}%, transparent)`
}

const selected = ref<HeatmapCell | null>(null)

function toggleCell(cell: HeatmapCell): void {
  selected.value =
    selected.value?.dayOfWeek === cell.dayOfWeek && selected.value.hour === cell.hour ? null : cell
}

function cellLabel(cell: HeatmapCell): string {
  const day = new Date(2024, 0, 1 + cell.dayOfWeek).toLocaleDateString(props.dateLocale, {
    weekday: 'long',
  })
  const hour = String(cell.hour).padStart(2, '0')
  return t('stats.heatmap.cellLabel', { day, hour, count: cell.count })
}

const selectedLabel = computed(() => (selected.value ? cellLabel(selected.value) : null))

// 168 celdas: con Tab se entra una sola vez en el mapa y por dentro se va con las flechas.
const grid = ref<HTMLElement | null>(null)
const focused = ref({ dayOfWeek: 0, hour: 0 })

function onKeydown(event: KeyboardEvent) {
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    Home: [0, -23],
    End: [0, 23],
  }
  const move = moves[event.key]
  if (!move) return
  event.preventDefault()
  const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value))
  focused.value = {
    dayOfWeek: clamp(focused.value.dayOfWeek + move[0], 6),
    hour: clamp(focused.value.hour + move[1], 23),
  }
  grid.value
    ?.querySelector<HTMLElement>(`[data-cell="${focused.value.dayOfWeek}-${focused.value.hour}"]`)
    ?.focus()
}
</script>

<template>
  <div v-if="hasData">
    <div class="flex gap-1">
      <div class="flex w-4 shrink-0 flex-col gap-[3px]" aria-hidden="true">
        <span
          v-for="dayOfWeek in 7"
          :key="dayOfWeek"
          class="flex h-3.5 items-center text-[0.55rem] text-text-muted"
        >
          {{ dayLabel(dayOfWeek - 1) }}
        </span>
      </div>
      <div class="min-w-0 flex-1 overflow-x-auto">
        <div
          ref="grid"
          class="flex w-max flex-col gap-[3px] p-0.5"
          role="group"
          :aria-label="t('stats.heatmap.title')"
          @keydown="onKeydown"
        >
          <div v-for="dayOfWeek in 7" :key="dayOfWeek" class="flex gap-[3px]">
            <button
              v-for="cell in cellsForDay(dayOfWeek - 1)"
              :key="cell.hour"
              type="button"
              class="heatmap-cell h-3.5 w-3.5 shrink-0 rounded-sm transition-transform"
              :class="{
                'heatmap-cell-selected':
                  selected?.dayOfWeek === cell.dayOfWeek && selected.hour === cell.hour,
              }"
              :style="{ backgroundColor: cellColor(cell.count) }"
              :data-cell="`${cell.dayOfWeek}-${cell.hour}`"
              :tabindex="
                focused.dayOfWeek === cell.dayOfWeek && focused.hour === cell.hour ? 0 : -1
              "
              :aria-label="cellLabel(cell)"
              @focus="focused = { dayOfWeek: cell.dayOfWeek, hour: cell.hour }"
              @click="toggleCell(cell)"
            />
          </div>
        </div>
        <!-- Cada rótulo ocupa seis celdas (14 px más 3 de hueco), para caer sobre su hora. -->
        <div class="mt-1 flex w-max px-0.5 text-[0.55rem] text-text-muted" aria-hidden="true">
          <span v-for="hour in [0, 6, 12, 18]" :key="hour" class="w-[102px]">{{ hour }}h</span>
        </div>
      </div>
    </div>
    <p role="status" class="mt-2 min-h-[1rem] text-center text-xs text-text-muted">
      {{ selectedLabel ?? t('stats.heatmap.hint') }}
    </p>
  </div>
  <p v-else class="py-2 text-center text-sm text-text-muted">{{ t('stats.noDataYet') }}</p>
</template>

<style scoped>
.heatmap-cell-selected {
  outline: 2px solid var(--color-feed);
  outline-offset: 1px;
  transform: scale(1.15);
}
</style>
