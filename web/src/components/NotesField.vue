<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

// Nota opcional de un registro. Plegada en un botón hasta que hace falta: el registro
// rápido es lo de cada día y un campo más siempre abierto solo estorbaría. Quien la usa
// le cambia la `key` al abrir la hoja, para que vuelva a salir plegada (o abierta, si el
// registro ya tiene nota).
const props = defineProps<{ id: string; modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()

const { t } = useI18n()
// Tope de la API (`max:2000`).
const MAX_LENGTH = 2000
const expanded = ref(props.modelValue !== '')
const field = ref<HTMLTextAreaElement | null>(null)

async function expand() {
  expanded.value = true
  await nextTick()
  field.value?.focus()
}
</script>

<template>
  <button
    v-if="!expanded"
    type="button"
    class="self-start py-1 text-sm font-semibold text-brand-text"
    @click="expand"
  >
    {{ t('dashboard.notes.add') }}
  </button>
  <div v-else>
    <label :for="id" class="field-label">{{ t('dashboard.notes.label') }}</label>
    <textarea
      :id="id"
      ref="field"
      :value="modelValue"
      rows="2"
      :maxlength="MAX_LENGTH"
      class="field-input"
      @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
    ></textarea>
  </div>
</template>
