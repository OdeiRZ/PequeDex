<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useDateLocale } from '@/composables/useDateLocale'
import { useFeedback } from '@/composables/useFeedback'
import { requestErrorMessage } from '@/lib/api'
import { useAuthStore, type DeviceSession } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'

// Los dispositivos con la sesión abierta, para cerrar la de un móvil perdido o prestado
// sin tener que cambiar la contraseña. Plegada: solo se piden al abrirla.
const auth = useAuthStore()
const toast = useToastStore()
const feedback = useFeedback()
const dateLocale = useDateLocale()
const { t } = useI18n()

const open = ref(false)
const sessions = ref<DeviceSession[] | null>(null)
const loadFailed = ref(false)
const busy = ref(false)
/** Lo que se ha tocado una vez y espera la confirmación. */
const confirming = ref<number | 'others' | null>(null)

// La de este dispositivo siempre arriba: es la que da sentido a las demás.
const sorted = computed(() =>
  [...(sessions.value ?? [])].sort((a, b) => Number(b.current) - Number(a.current)),
)
const others = computed(() => sorted.value.filter((session) => !session.current).length)

async function load() {
  loadFailed.value = false
  try {
    sessions.value = await auth.fetchSessions()
  } catch {
    loadFailed.value = true
  }
}

function onToggle() {
  open.value = !open.value
  confirming.value = null
  if (open.value) void load()
}

const nameOf = (session: DeviceSession) => session.device_name ?? t('profile.sessions.unnamed')

const lastUsed = (iso: string) =>
  new Date(iso).toLocaleString(dateLocale.value, { dateStyle: 'medium', timeStyle: 'short' })

async function onClose(target: number | 'others') {
  if (confirming.value !== target) {
    feedback.tap()
    confirming.value = target
    return
  }
  confirming.value = null
  busy.value = true
  try {
    await (target === 'others' ? auth.closeOtherSessions() : auth.closeSession(target))
    toast.show(t(target === 'others' ? 'profile.sessions.othersClosed' : 'profile.sessions.closed'))
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.sessions.closeError')), 'error')
  } finally {
    busy.value = false
  }
  await load()
}
</script>

<template>
  <section class="mt-6 border-t border-border pt-5">
    <h4>
      <button
        type="button"
        class="flex w-full items-center gap-3 text-left"
        :aria-expanded="open"
        aria-controls="account-sessions"
        @click="onToggle"
      >
        <span class="min-w-0 flex-1">
          <span class="block font-display text-sm font-bold">{{
            t('profile.sessions.title')
          }}</span>
          <span class="block text-xs font-normal text-text-muted">{{
            t('profile.sessions.subtitle')
          }}</span>
        </span>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="h-4 w-4 shrink-0 text-text-muted transition-transform"
          :class="open && 'rotate-90'"
          aria-hidden="true"
        >
          <path d="M9 18l6-6-6-6" />
        </svg>
      </button>
    </h4>

    <div v-if="open" id="account-sessions" class="mt-3 flex flex-col gap-3">
      <p v-if="!sessions && !loadFailed" role="status" class="text-sm text-text-muted">
        {{ t('common.loading') }}
      </p>
      <div v-else-if="loadFailed" class="flex flex-col items-start gap-2">
        <p role="alert" class="text-sm text-danger">{{ t('profile.sessions.loadError') }}</p>
        <button type="button" class="btn-ghost px-3 py-1.5 text-sm" @click="load">
          {{ t('common.retry') }}
        </button>
      </div>

      <template v-else>
        <ul class="flex flex-col divide-y divide-border rounded-xl bg-surface-sunken px-3">
          <li
            v-for="session in sorted"
            :key="session.id"
            class="flex min-h-14 items-center justify-between gap-3 py-2"
          >
            <span class="min-w-0">
              <span class="block text-sm font-semibold break-words">{{ nameOf(session) }}</span>
              <span class="block text-xs text-text-muted">{{
                session.current
                  ? t('profile.sessions.current')
                  : t('profile.sessions.lastUsed', { date: lastUsed(session.last_used_at) })
              }}</span>
            </span>
            <button
              v-if="!session.current"
              type="button"
              class="shrink-0 !rounded-full !px-3.5 !py-2 text-sm"
              :class="confirming === session.id ? 'btn-danger' : 'btn-ghost !text-danger'"
              :disabled="busy"
              :aria-label="
                t(
                  confirming === session.id
                    ? 'profile.sessions.closeConfirmNamed'
                    : 'profile.sessions.closeNamed',
                  { name: nameOf(session) },
                )
              "
              @click="onClose(session.id)"
            >
              {{
                t(
                  confirming === session.id
                    ? 'profile.sessions.closeConfirm'
                    : 'profile.sessions.close',
                )
              }}
            </button>
          </li>
        </ul>
        <button
          v-if="others > 1"
          type="button"
          :class="
            confirming === 'others'
              ? 'btn-danger'
              : 'btn-ghost border border-danger/40 !text-danger'
          "
          :disabled="busy"
          @click="onClose('others')"
        >
          {{
            t(
              confirming === 'others'
                ? 'profile.sessions.closeOthersConfirm'
                : 'profile.sessions.closeOthers',
            )
          }}
        </button>
      </template>
    </div>
  </section>
</template>
