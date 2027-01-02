<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useBabiesStore } from '@/stores/babies'
import { useToastStore } from '@/stores/toast'
import { requestErrorMessage } from '@/lib/api'
import { inviteHash } from '@/lib/inviteLink'

// Código para que se una otro cuidador. Lo normal es mandárselo por mensaje: se copia o
// se comparte con un enlace que ya lo lleva puesto (lib/inviteLink.ts). Generar otro anula el
// anterior, así que se pregunta antes.
const props = defineProps<{ code: string; babyName: string | null }>()

const { t } = useI18n()
const router = useRouter()
const babies = useBabiesStore()
const toast = useToastStore()

const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
const confirming = ref(false)
const regenerating = ref(false)

const inviteUrl = computed(
  () =>
    window.location.origin +
    router.resolve({ name: 'dashboard', hash: inviteHash(props.code) }).href,
)

async function onCopy() {
  try {
    await navigator.clipboard.writeText(props.code)
    toast.show(t('dashboard.invite.copied'))
  } catch {
    // Sin permiso o sin contexto seguro: el código sigue a la vista para copiarlo a mano.
    toast.show(t('dashboard.invite.copyError'), 'error')
  }
}

async function onShare() {
  const { babyName: name, code } = props
  try {
    await navigator.share({
      title: 'PequeDex',
      text: name
        ? t('dashboard.invite.shareText', { name, code })
        : t('dashboard.invite.shareTextUnnamed', { code }),
      url: inviteUrl.value,
    })
  } catch {
    // Cerrar el menú de compartir también llega aquí: no es un error que avisar.
  }
}

async function onRegenerate() {
  regenerating.value = true
  try {
    await babies.regenerateInviteCode()
    confirming.value = false
    toast.show(t('dashboard.invite.regenerated'))
  } catch (error) {
    toast.show(requestErrorMessage(error, t('dashboard.invite.regenerateError')), 'error')
  } finally {
    regenerating.value = false
  }
}
</script>

<template>
  <div class="flex flex-col gap-2 rounded-xl bg-white/15 px-3 py-2.5 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span>{{ t('dashboard.invite.label') }}</span>
      <code class="text-base font-bold tracking-wider tabular-nums select-all">{{ code }}</code>
    </div>
    <div class="flex flex-wrap gap-2">
      <button type="button" class="invite-action" @click="onCopy">
        {{ t('dashboard.invite.copy') }}
      </button>
      <button v-if="canShare" type="button" class="invite-action" @click="onShare">
        {{ t('dashboard.invite.share') }}
      </button>
      <button
        v-if="!confirming"
        type="button"
        class="invite-action ml-auto !bg-transparent underline underline-offset-2"
        @click="confirming = true"
      >
        {{ t('dashboard.invite.regenerate') }}
      </button>
    </div>
    <div v-if="confirming" role="alert" class="flex flex-col gap-2 border-t border-white/25 pt-2">
      <p>{{ t('dashboard.invite.regenerateConfirm') }}</p>
      <div class="flex gap-2">
        <button type="button" class="invite-action" :disabled="regenerating" @click="onRegenerate">
          {{ t('dashboard.invite.regenerateYes') }}
        </button>
        <button type="button" class="invite-action !bg-transparent" @click="confirming = false">
          {{ t('common.cancel') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.invite-action {
  min-height: 2.25rem;
  border-radius: 999px;
  background: rgb(255 255 255 / 0.2);
  padding: 0.25rem 0.9rem;
  font-size: 0.8rem;
  font-weight: 700;
}

.invite-action:disabled {
  opacity: 0.6;
}
</style>
