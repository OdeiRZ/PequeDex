<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

// Borrar en dos toques: el primero cambia el texto y el segundo borra. Si no llega el
// segundo, vuelve solo a su sitio. Para lo que no se puede recuperar con "Deshacer".
defineProps<{ label: string; disabled?: boolean }>()
const emit = defineEmits<{ confirm: [] }>()

const RESET_MS = 4000

const { t } = useI18n()
const confirming = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

function onClick() {
  clearTimeout(timer)
  if (confirming.value) {
    confirming.value = false
    emit('confirm')
    return
  }
  confirming.value = true
  timer = setTimeout(() => (confirming.value = false), RESET_MS)
}

onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <button
    type="button"
    class="min-h-11 rounded-xl px-3 text-sm font-semibold transition-colors"
    :class="confirming ? 'bg-danger text-surface' : 'text-danger'"
    :disabled="disabled"
    @click="onClick"
  >
    <span aria-live="polite">{{ confirming ? t('common.deleteConfirmTap') : label }}</span>
  </button>
</template>
