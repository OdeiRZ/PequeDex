<script setup lang="ts" generic="T extends string | number | null">
import { computed, ref } from 'vue'
import { useFeedback } from '@/composables/useFeedback'

// Opciones excluyentes en forma de pastillas. Para el teclado y los lectores de pantalla
// es un grupo de radio de verdad: se entra con Tab en la opción elegida y se cambia con
// las flechas (o Inicio/Fin), en vez de recorrer las pastillas una a una con Tab.
// El nombre del grupo lo pone quien lo usa con `aria-label`.
const props = withDefaults(
  defineProps<{
    modelValue: T
    options: { value: T; label: string; class?: string }[]
    /** Clases de la caja: por defecto, las pastillas fluyen en varias líneas. */
    layout?: string
    chip?: string
  }>(),
  { layout: 'flex flex-wrap items-center gap-2', chip: 'px-3' },
)
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const feedback = useFeedback()
const root = ref<HTMLElement | null>(null)

const selectedIndex = computed(() =>
  Math.max(
    0,
    props.options.findIndex((option) => option.value === props.modelValue),
  ),
)

function select(value: T) {
  // Volver a tocar la opción ya activa no cambia nada: sin sonido ni vibración.
  if (value === props.modelValue) return
  feedback.select()
  emit('update:modelValue', value)
}

function onKeydown(event: KeyboardEvent) {
  const last = props.options.length - 1
  const current = selectedIndex.value
  const targets: Record<string, number> = {
    ArrowRight: current === last ? 0 : current + 1,
    ArrowDown: current === last ? 0 : current + 1,
    ArrowLeft: current === 0 ? last : current - 1,
    ArrowUp: current === 0 ? last : current - 1,
    Home: 0,
    End: last,
  }
  const target = targets[event.key]
  if (target === undefined) return
  event.preventDefault()
  select(props.options[target]!.value)
  root.value?.querySelectorAll<HTMLElement>('[role="radio"]')[target]?.focus()
}
</script>

<template>
  <div ref="root" :class="layout" role="radiogroup" @keydown="onKeydown">
    <button
      v-for="(option, index) in options"
      :key="String(option.value)"
      type="button"
      role="radio"
      class="rounded-full border-2 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors"
      :class="[
        chip,
        option.class,
        option.value === modelValue
          ? 'border-brand bg-brand/10 text-brand-text'
          : 'border-border text-text-muted',
      ]"
      :aria-checked="option.value === modelValue"
      :tabindex="index === selectedIndex ? 0 : -1"
      @click="select(option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>
