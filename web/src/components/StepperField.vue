<script setup lang="ts">
import { onUnmounted } from 'vue'

// Campo numérico con − y + a los lados: los botones cubren el ajuste habitual y el campo
// deja escribir un valor exacto. Mantener pulsado repite. El valor es el texto del
// <input> (no un número) para distinguir "vacío" de 0.
const props = withDefaults(
  defineProps<{
    id: string
    modelValue: string
    step: number
    min: number
    max: number
    /** Decimales que acepta y con los que se escribe el valor. */
    decimals?: number
    /** Desde dónde parten los botones si el campo está vacío. */
    fallback: number
    suffix?: string
    decreaseLabel: string
    increaseLabel: string
  }>(),
  { decimals: 0, suffix: undefined },
)
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

function adjust(direction: 1 | -1) {
  const current = Number(props.modelValue) || props.fallback
  // De 1 ml a 10, no a 11: por debajo de un paso, "+" sube al primer paso redondo.
  const next =
    direction === 1 && current < props.step ? props.step : current + direction * props.step
  const clamped = Math.min(props.max, Math.max(props.min, next))
  emit('update:modelValue', clamped.toFixed(props.decimals))
}

// Mantener pulsado: una pausa antes de la primera repetición (un toque normal nunca
// cuenta dos veces) y después a ritmo constante, hasta soltar.
const REPEAT_DELAY_MS = 420
const REPEAT_EVERY_MS = 90
let delay: ReturnType<typeof setTimeout> | undefined
let repeat: ReturnType<typeof setInterval> | undefined
let handledByPointer = false

function stop() {
  clearTimeout(delay)
  clearInterval(repeat)
}

function onPointerDown(direction: 1 | -1) {
  handledByPointer = true
  stop()
  adjust(direction)
  delay = setTimeout(() => {
    repeat = setInterval(() => adjust(direction), REPEAT_EVERY_MS)
  }, REPEAT_DELAY_MS)
}

// Teclado y lectores de pantalla no pulsan, solo hacen clic: sin esto los botones no
// respondían. El clic que sigue a una pulsación ya contada se ignora.
function onClick(direction: 1 | -1) {
  if (!handledByPointer) adjust(direction)
  handledByPointer = false
}

onUnmounted(stop)

const buttons = [
  { direction: -1, sign: '−', label: 'decreaseLabel' },
  { direction: 1, sign: '+', label: 'increaseLabel' },
] as const
</script>

<template>
  <div class="flex items-center gap-2">
    <template v-for="button in buttons" :key="button.direction">
      <div v-if="button.direction === 1" class="relative flex-1">
        <input
          :id="id"
          :value="modelValue"
          type="number"
          :inputmode="decimals > 0 ? 'decimal' : 'numeric'"
          :min="min"
          :max="max"
          :step="decimals > 0 ? step : 1"
          required
          class="field-input text-center"
          :class="suffix && 'px-10'"
          @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
        />
        <span
          v-if="suffix"
          class="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-text-muted"
          >{{ suffix }}</span
        >
      </div>
      <button
        type="button"
        class="grid h-11 w-11 shrink-0 touch-manipulation place-items-center rounded-xl border border-border text-lg font-bold text-brand-text transition-transform select-none active:scale-90 active:bg-brand/10"
        :aria-label="$props[button.label]"
        @pointerdown="onPointerDown(button.direction)"
        @pointerup="stop"
        @pointercancel="stop"
        @pointerleave="stop"
        @click="onClick(button.direction)"
      >
        {{ button.sign }}
      </button>
    </template>
  </div>
</template>
