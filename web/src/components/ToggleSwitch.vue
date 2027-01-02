<script setup lang="ts">
import { useFeedback } from '@/composables/useFeedback'

// El interruptor de toda la app. Apagado se reconoce por el borde y la bolita oscura, no
// solo por el fondo, que sobre una tarjeta apenas se distinguía. Dentro de un <label>, la
// fila entera lo cambia.
defineProps<{ label: string }>()
const on = defineModel<boolean>({ required: true })
const feedback = useFeedback()

function toggle() {
  feedback.tap()
  on.value = !on.value
}
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="on"
    :aria-label="label"
    class="tap-area relative h-7 w-12 shrink-0 rounded-full border-2 transition-colors duration-150"
    :class="on ? 'border-brand bg-brand' : 'border-field-border'"
    @click="toggle"
  >
    <span
      class="switch-thumb absolute top-0.5 h-5 w-5 rounded-full"
      :class="on ? 'bg-surface' : 'bg-field-border'"
      :style="{ left: on ? '22px' : '2px' }"
    ></span>
  </button>
</template>

<style scoped>
.switch-thumb {
  transition: left 0.32s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@media (prefers-reduced-motion: reduce) {
  .switch-thumb {
    transition: none;
  }
}
</style>
