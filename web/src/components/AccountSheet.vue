<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { downloadBlob } from '@/lib/downloadBlob'
import { shrinkPhoto } from '@/lib/shrinkPhoto'
import { useAuthStore } from '@/stores/auth'
import type { DiaperSize, TemperatureMethod } from '@/stores/babies'
import { useToastStore } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import BottomSheet from '@/components/BottomSheet.vue'
import CategoryIcon from '@/components/CategoryIcon.vue'
import ChipRadioGroup from '@/components/ChipRadioGroup.vue'
import PasswordField from '@/components/PasswordField.vue'
import SegmentedControl from '@/components/SegmentedControl.vue'
import SessionsSection from '@/components/SessionsSection.vue'
import ToggleSwitch from '@/components/ToggleSwitch.vue'
import UserAvatar from '@/components/UserAvatar.vue'
import { useFeedback } from '@/composables/useFeedback'
import {
  ALL_CATEGORIES,
  categoryStrongBg,
  MIN_ACTION_BAR_CATEGORIES,
  type Category,
} from '@/lib/category'
import { DIAPER_SIZES } from '@/lib/diaperSize'
import { FEED_DURATION_OPTIONS, feedDurationLabel } from '@/lib/feedDuration'
import { TEMPERATURE_METHODS } from '@/lib/temperature'
import { requestErrorMessage } from '@/lib/api'
import { setLocale } from '@/i18n'

// Mounted once in App.vue, a sibling of AppHeader (which opens this via
// `ui.openAccountSheet()`, a shared store flag - AppHeader is a sibling
// component, not an ancestor, so it can't reach a sheet living inside
// any one view directly). Used to live inside DashboardView.vue, which
// meant the avatar/"Tu cuenta" link only worked while that view was
// mounted - it silently did nothing from any other route (found live:
// the link went dead on /contracciones). Living here instead, next to
// AppHeader, it works from every route.
const auth = useAuthStore()
const router = useRouter()
const toast = useToastStore()
const ui = useUiStore()
const feedback = useFeedback()
const { t, locale } = useI18n()

const profileName = ref('')
const profileEmail = ref('')
// Cambiar el email pide la contraseña actual (si no, un token robado bastaría para quedarse
// con la cuenta): el campo solo aparece cuando el email escrito es otro.
const profileCurrentPassword = ref('')
const emailChanged = computed(
  () => profileEmail.value.trim().toLowerCase() !== (auth.user?.email ?? '').toLowerCase(),
)
const savingProfile = ref(false)

// No quick toggle in the header anymore (freed up nav space) - a caregiver
// sets this once, from "Tu cuenta", the same place as everything else
// about their own account. Login/register have no account to hold a
// preference yet, so they fall back to the browser's language (see
// i18n.ts) instead of offering a switcher of their own.
const localeOptions = computed(() => [
  { value: 'es' as const, label: t('language.es') },
  { value: 'en' as const, label: t('language.en') },
])

// SegmentedControl's generic type param resolves to `string`, not
// `Locale`, because `locale` from useI18n() is itself typed as plain
// `string` (no module augmentation ties it to our own Locale union) -
// narrow it back down before storing.
async function onSelectLocale(value: string) {
  if (value !== 'es' && value !== 'en') return

  try {
    await setLocale(value)
  } catch {
    toast.show(t('common.downloadError'), 'error')
  }
}

const currentPassword = ref('')
const newPassword = ref('')
const newPasswordConfirmation = ref('')
const savingPassword = ref(false)

const avatarInput = ref<HTMLInputElement | null>(null)
const uploadingAvatar = ref(false)

// Briefly morphs the button itself into a checkmark instead of relying
// on the toast alone - both these forms stay open after saving (unlike
// the quick-log sheets, which close immediately), so there's actually
// time for the confirmation to be seen right where the tap happened.
// The timeout that hides it again is tracked and cleared before each
// new one is scheduled - without that, saving twice in quick succession
// (the button re-enables the moment the first request resolves, well
// before its own 1300ms is up) let the *first* save's timeout hide the
// *second* save's confirmation early, cutting it down to under 200ms.
const justSavedProfile = ref(false)
const justSavedPassword = ref(false)
let justSavedProfileTimer: ReturnType<typeof setTimeout> | undefined
let justSavedPasswordTimer: ReturnType<typeof setTimeout> | undefined

async function onSubmitProfile() {
  savingProfile.value = true

  try {
    await auth.updateProfile({
      name: profileName.value,
      email: profileEmail.value,
      ...(emailChanged.value ? { current_password: profileCurrentPassword.value } : {}),
    })
    profileCurrentPassword.value = ''
    toast.show(t('profile.toastSaved'))
    justSavedProfile.value = true
    clearTimeout(justSavedProfileTimer)
    justSavedProfileTimer = setTimeout(() => {
      justSavedProfile.value = false
    }, 1300)
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.saveError')), 'error')
  } finally {
    savingProfile.value = false
  }
}

async function onSubmitPassword() {
  savingPassword.value = true

  try {
    await auth.updatePassword({
      current_password: currentPassword.value,
      password: newPassword.value,
      password_confirmation: newPasswordConfirmation.value,
    })
    currentPassword.value = ''
    newPassword.value = ''
    newPasswordConfirmation.value = ''
    toast.show(t('profile.toastPasswordSaved'))
    justSavedPassword.value = true
    clearTimeout(justSavedPasswordTimer)
    justSavedPasswordTimer = setTimeout(() => {
      justSavedPassword.value = false
    }, 1300)
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.passwordError')), 'error')
  } finally {
    savingPassword.value = false
  }
}

// "Tus datos": descargar todo lo que hay de esta cuenta y borrarla. Lo
// segundo pide la contraseña y se explica antes de pedirla.
const exportingData = ref(false)
const deleteOpen = ref(false)
const deletePassword = ref('')
const deletingAccount = ref(false)
// Si ya se descargó la copia en esta apertura de la hoja: el botón lo confirma
// y, dentro de "Eliminar mi cuenta", deja de proponerla.
const exportedData = ref(false)

async function onExportData() {
  exportingData.value = true

  try {
    const blob = await auth.exportData()
    downloadBlob(blob, 'pequedex-datos.json')
    exportedData.value = true
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.yourData.exportError')), 'error')
  } finally {
    exportingData.value = false
  }
}

function onCancelDelete() {
  deleteOpen.value = false
  deletePassword.value = ''
}

async function onDeleteAccount() {
  deletingAccount.value = true

  try {
    await auth.deleteAccount(deletePassword.value)
    deletePassword.value = ''
    deleteOpen.value = false
    ui.closeAccountSheet()
    toast.show(t('profile.yourData.deleted'))
    await router.push({ name: 'welcome' })
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.yourData.deleteError')), 'error')
  } finally {
    deletingAccount.value = false
  }
}

function onPickAvatar() {
  avatarInput.value?.click()
}

async function onAvatarSelected(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return

  uploadingAvatar.value = true

  try {
    await auth.uploadAvatar(await shrinkPhoto(file))
    toast.show(t('profile.toastAvatarSaved'))
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.avatarError')), 'error')
  } finally {
    uploadingAvatar.value = false
    ;(event.target as HTMLInputElement).value = ''
  }
}

async function onRemoveAvatar() {
  uploadingAvatar.value = true

  try {
    await auth.removeAvatar()
    toast.show(t('profile.toastAvatarRemoved'))
  } catch (error) {
    toast.show(requestErrorMessage(error, t('profile.avatarError')), 'error')
  } finally {
    uploadingAvatar.value = false
  }
}

// --- Ajustes que se guardan al tocarlos ---

/**
 * Un ajuste sin botón "Guardar": cambia en el acto, sin bloquear nada mientras se envía, y
 * solo vuelve atrás si el servidor lo rechaza (y no se ha vuelto a tocar mientras tanto).
 */
function savedSetting<T>(stored: () => T, save: (value: T) => Promise<void>) {
  const current = shallowRef(stored())
  let lastSave = 0

  async function choose(next: T) {
    const previous = current.value
    current.value = next

    const thisSave = ++lastSave
    try {
      await save(next)
    } catch {
      if (thisSave === lastSave) {
        current.value = previous
        toast.show(t('profile.settingError'), 'error')
      }
    }
  }

  return {
    current,
    choose,
    /** Vuelve a lo que tiene la cuenta. */
    reset: () => {
      current.value = stored()
    },
  }
}

// Los interruptores, por orden: primero qué se ve en el panel y luego cómo responde la app.
const switches = [
  {
    title: 'profile.predictions.title',
    description: 'profile.predictions.description',
    ...savedSetting(
      () => auth.user?.predictions_enabled ?? true,
      (on) => auth.updatePredictionsEnabled(on),
    ),
  },
  {
    title: 'profile.todaySummary.title',
    description: 'profile.todaySummary.description',
    ...savedSetting(
      () => auth.user?.today_summary_enabled ?? true,
      (on) => auth.updateTodaySummaryEnabled(on),
    ),
  },
  // Sonidos y Estadísticas solo muestran u ocultan su tarjeta del panel: la pantalla sigue
  // accesible por su dirección.
  {
    title: 'profile.soundsEnabled.title',
    description: 'profile.soundsEnabled.description',
    ...savedSetting(
      () => auth.user?.sounds_enabled ?? true,
      (on) => auth.updateSoundsEnabled(on),
    ),
  },
  {
    title: 'profile.statsEnabled.title',
    description: 'profile.statsEnabled.description',
    ...savedSetting(
      () => auth.user?.stats_enabled ?? true,
      (on) => auth.updateStatsEnabled(on),
    ),
  },
  {
    title: 'profile.alertsEnabled.title',
    description: 'profile.alertsEnabled.description',
    ...savedSetting(
      () => auth.user?.alerts_enabled ?? true,
      (on) => auth.updateAlertsEnabled(on),
    ),
  },
  {
    title: 'profile.temperaturePanelEnabled.title',
    description: 'profile.temperaturePanelEnabled.description',
    ...savedSetting(
      () => auth.user?.temperature_panel_enabled ?? true,
      (on) => auth.updateTemperaturePanelEnabled(on),
    ),
  },
  // Apagado por defecto: la papelera siempre visible es lo conocido hasta que alguien elige
  // cambiarla por el gesto.
  {
    title: 'profile.swipeToDelete.title',
    description: 'profile.swipeToDelete.description',
    ...savedSetting(
      () => auth.user?.swipe_to_delete_enabled ?? false,
      (on) => auth.updateSwipeToDeleteEnabled(on),
    ),
  },
  {
    title: 'profile.interactionFeedback.title',
    description: 'profile.interactionFeedback.description',
    ...savedSetting(
      () => auth.user?.interaction_feedback_enabled ?? true,
      (on) => auth.updateInteractionFeedbackEnabled(on),
    ),
  },
]

// --- Ajustes: barra de accesos ---

const actionBar = savedSetting<Category[]>(
  () => auth.user?.action_bar_categories ?? [...ALL_CATEGORIES],
  (categories) => auth.updateActionBarCategories(categories),
)

// "Hitos" se pinta al final de la misma fila, pero es el interruptor maestro de la función
// y no "qué icono muestro en la barra": tiene su propio ajuste y no cuenta para el mínimo.
const milestones = savedSetting(
  () => auth.user?.milestones_enabled ?? true,
  (on) => auth.updateMilestonesEnabled(on),
)

const actionBarToggleOptions = computed(() => [
  { category: 'feed' as const, label: t('dashboard.quickLog.feed') },
  { category: 'sleep' as const, label: t('dashboard.quickLog.sleep') },
  { category: 'diaper' as const, label: t('dashboard.quickLog.diaper') },
  { category: 'growth' as const, label: t('dashboard.quickLog.growth') },
  // Desactivada por defecto (no está en ALL_CATEGORIES): solo hace falta
  // cuando el bebé está malito.
  { category: 'temperature' as const, label: t('dashboard.quickLog.temperature') },
])

// Con MIN_ACTION_BAR_CATEGORIES marcadas, la plantilla deshabilita las que quedan: así nadie
// llega al error 422 del servidor.
function toggleActionBarCategory(category: Category) {
  const selected = actionBar.current.value
  const isSelected = selected.includes(category)
  if (isSelected && selected.length <= MIN_ACTION_BAR_CATEGORIES) return

  feedback.tap()
  void actionBar.choose(
    isSelected ? selected.filter((c) => c !== category) : [...selected, category],
  )
}

function toggleMilestones() {
  feedback.tap()
  void milestones.choose(!milestones.current.value)
}

// --- Ajustes: valores por defecto de los formularios ---

// Solo preseleccionan al CREAR una entrada (ver `openSheet()` en DashboardView.vue): al
// editar se ve siempre lo guardado.
const diaperSizeOptions = computed(() => [
  { value: '' as DiaperSize | '', label: t('dashboard.diaperForm.sizeUnspecified') },
  ...DIAPER_SIZES.map((size) => ({ value: size as DiaperSize | '', label: size })),
])
const defaultDiaperSize = savedSetting<DiaperSize | ''>(
  () => auth.user?.default_diaper_size ?? '',
  (size) => auth.updateDefaultDiaperSize(size || null),
)

const temperatureMethodOptions = computed(() => [
  { value: '' as TemperatureMethod | '', label: t('dashboard.temperatureForm.methodUnspecified') },
  ...TEMPERATURE_METHODS.map((method) => ({
    value: method as TemperatureMethod | '',
    label: t(`dashboard.temperatureForm.methods.${method}`),
  })),
])
const defaultTemperatureMethod = savedSetting<TemperatureMethod | ''>(
  () => auth.user?.default_temperature_method ?? '',
  (method) => auth.updateDefaultTemperatureMethod(method || null),
)

const feedDurationOptions = computed(() => [
  {
    value: null as number | null,
    label: t('dashboard.feedForm.durationUnspecified'),
    class: 'col-span-2',
  },
  ...FEED_DURATION_OPTIONS.map((minutes) => ({
    value: minutes as number | null,
    label: feedDurationLabel(minutes),
  })),
])
const defaultFeedDuration = savedSetting<number | null>(
  () => auth.user?.default_feed_duration_minutes ?? null,
  (minutes) => auth.updateDefaultFeedDuration(minutes),
)

const savedSettings = [
  ...switches,
  actionBar,
  milestones,
  defaultDiaperSize,
  defaultTemperatureMethod,
  defaultFeedDuration,
]

// Cuántas veces se ha abierto: la lista de sesiones empieza plegada cada vez.
const sheetOpenings = ref(0)

// Reset the form fields each time the sheet opens, in response to the
// shared `ui.accountSheetOpen` flag - not at a call site, since this
// component has none of its own (AppHeader opens it via the store).
watch(
  () => ui.accountSheetOpen,
  (open) => {
    if (!open) return

    sheetOpenings.value++
    profileName.value = auth.user?.name ?? ''
    profileEmail.value = auth.user?.email ?? ''
    profileCurrentPassword.value = ''
    currentPassword.value = ''
    newPassword.value = ''
    newPasswordConfirmation.value = ''
    for (const setting of savedSettings) setting.reset()
    exportedData.value = false
    deleteOpen.value = false
    deletePassword.value = ''
  },
  // Si se toca el avatar antes de que este fichero llegue, nace ya abierta (ver App.vue).
  { immediate: true },
)
</script>

<template>
  <BottomSheet :open="ui.accountSheetOpen" @update:open="ui.closeAccountSheet">
    <div class="mb-4 flex items-center justify-between">
      <h3 class="font-display text-base font-bold">{{ t('profile.title') }}</h3>
      <button
        type="button"
        class="text-sm font-semibold text-brand-text"
        @click="ui.closeAccountSheet()"
      >
        {{ t('common.close') }}
      </button>
    </div>

    <div class="mb-5 flex items-center gap-4">
      <UserAvatar :name="auth.user?.name ?? ''" :avatar="auth.user?.avatar" :size="64" />
      <div class="flex flex-1 flex-col items-start gap-2">
        <input
          ref="avatarInput"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          class="hidden"
          @change="onAvatarSelected"
        />
        <button
          v-press
          type="button"
          :disabled="uploadingAvatar"
          class="btn-ghost px-3 py-1.5 text-sm"
          @click="onPickAvatar"
        >
          {{ t('profile.uploadAvatar') }}
        </button>
        <button
          v-if="auth.user?.avatar"
          type="button"
          :disabled="uploadingAvatar"
          class="text-sm font-semibold text-danger"
          @click="onRemoveAvatar"
        >
          {{ t('profile.removeAvatar') }}
        </button>
      </div>
    </div>

    <form class="mb-6 flex flex-col gap-4" @submit.prevent="onSubmitProfile">
      <div>
        <label for="profile-name" class="field-label">{{ t('profile.name') }}</label>
        <input
          id="profile-name"
          v-model="profileName"
          type="text"
          required
          autocomplete="name"
          class="field-input"
        />
      </div>
      <div>
        <label for="profile-email" class="field-label">{{ t('profile.email') }}</label>
        <input
          id="profile-email"
          v-model="profileEmail"
          type="email"
          required
          autocomplete="email"
          class="field-input"
        />
      </div>
      <div v-if="emailChanged">
        <label for="profile-email-password" class="field-label">{{
          t('profile.currentPassword')
        }}</label>
        <input
          id="profile-email-password"
          v-model="profileCurrentPassword"
          type="password"
          required
          autocomplete="current-password"
          class="field-input"
        />
      </div>
      <button
        v-press
        type="submit"
        :disabled="savingProfile"
        class="btn-primary save-btn"
        :class="justSavedProfile && 'is-saved'"
      >
        <span class="save-btn-label">{{ t('common.save') }}</span>
        <svg
          class="save-btn-check"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M5 13l4 4L19 7" />
        </svg>
      </button>
    </form>

    <div class="border-t border-border pt-5">
      <span class="field-label">{{ t('language.label') }}</span>
      <SegmentedControl
        :model-value="locale"
        :options="localeOptions"
        :aria-label="t('language.label')"
        @update:model-value="onSelectLocale"
      />
    </div>

    <!-- La fila entera es la etiqueta: se cambia tocando también el texto. -->
    <div class="mt-6 flex flex-col gap-4 border-t border-border pt-5">
      <label
        v-for="(setting, index) in switches"
        :key="setting.title"
        class="flex items-start justify-between gap-4"
      >
        <span>
          <span class="field-label">{{ t(setting.title) }}</span>
          <span :id="`setting-${index}`" class="block text-xs text-text-muted">{{
            t(setting.description)
          }}</span>
        </span>
        <ToggleSwitch
          :model-value="setting.current.value"
          :label="t(setting.title)"
          :aria-describedby="`setting-${index}`"
          @update:model-value="setting.choose"
        />
      </label>
    </div>

    <div class="mt-6 border-t border-border pt-5">
      <span class="field-label">{{ t('profile.actionBar.title') }}</span>
      <p class="mb-3 text-xs text-text-muted">
        {{ t('profile.actionBar.description', { min: MIN_ACTION_BAR_CATEGORIES }) }}
      </p>

      <div class="flex flex-wrap gap-3">
        <button
          v-for="option in actionBarToggleOptions"
          :key="option.category"
          type="button"
          :aria-pressed="actionBar.current.value.includes(option.category)"
          :aria-label="option.label"
          :disabled="
            actionBar.current.value.includes(option.category) &&
            actionBar.current.value.length <= MIN_ACTION_BAR_CATEGORIES
          "
          class="group flex select-none flex-col items-center gap-1.5 text-[0.65rem] font-semibold disabled:cursor-not-allowed"
          :class="
            actionBar.current.value.includes(option.category) ? 'text-text' : 'text-text-muted'
          "
          @click="toggleActionBarCategory(option.category)"
        >
          <span class="relative">
            <span
              class="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 shadow-sm transition-[transform,background-color,border-color] duration-150 ease-out group-active:scale-90 group-disabled:shadow-none"
              :class="
                actionBar.current.value.includes(option.category)
                  ? [categoryStrongBg[option.category], 'border-transparent text-white']
                  : 'border-border bg-surface text-text-muted group-hover:border-text-muted group-disabled:opacity-50'
              "
            >
              <CategoryIcon :category="option.category" class="h-5 w-5" />
            </span>
            <span
              v-if="actionBar.current.value.includes(option.category)"
              class="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border-2 border-surface bg-brand text-brand-ink"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="3.5"
                class="h-2 w-2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </span>
          </span>
          {{ option.label }}
        </button>

        <!-- "Hitos": ver `milestones`. -->
        <button
          type="button"
          :aria-pressed="milestones.current.value"
          :aria-label="t('dashboard.quickLog.milestone')"
          class="group flex select-none flex-col items-center gap-1.5 text-[0.65rem] font-semibold"
          :class="milestones.current.value ? 'text-text' : 'text-text-muted'"
          @click="toggleMilestones"
        >
          <span class="relative">
            <span
              class="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 shadow-sm transition-[transform,background-color,border-color] duration-150 ease-out group-active:scale-90"
              :class="
                milestones.current.value
                  ? [categoryStrongBg.milestone, 'border-transparent text-white']
                  : 'border-border bg-surface text-text-muted group-hover:border-text-muted'
              "
            >
              <CategoryIcon category="milestone" class="h-5 w-5" />
            </span>
            <span
              v-if="milestones.current.value"
              class="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border-2 border-surface bg-brand text-brand-ink"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="3.5"
                class="h-2 w-2"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </span>
          </span>
          {{ t('dashboard.quickLog.milestone') }}
        </button>
      </div>
    </div>

    <div class="mt-6 border-t border-border pt-5">
      <span class="field-label">{{ t('profile.defaultDiaperSize.title') }}</span>
      <p class="text-xs text-text-muted">{{ t('profile.defaultDiaperSize.description') }}</p>
      <ChipRadioGroup
        class="mt-2"
        :model-value="defaultDiaperSize.current.value"
        :options="diaperSizeOptions"
        :aria-label="t('profile.defaultDiaperSize.title')"
        @update:model-value="defaultDiaperSize.choose"
      />
    </div>

    <div class="mt-4">
      <span class="field-label">{{ t('profile.defaultTemperatureMethod.title') }}</span>
      <p class="text-xs text-text-muted">
        {{ t('profile.defaultTemperatureMethod.description') }}
      </p>
      <ChipRadioGroup
        class="mt-2"
        :model-value="defaultTemperatureMethod.current.value"
        :options="temperatureMethodOptions"
        :aria-label="t('profile.defaultTemperatureMethod.title')"
        @update:model-value="defaultTemperatureMethod.choose"
      />
    </div>

    <div class="mt-4">
      <span class="field-label">{{ t('profile.defaultFeedDuration.title') }}</span>
      <p class="text-xs text-text-muted">{{ t('profile.defaultFeedDuration.description') }}</p>
      <ChipRadioGroup
        class="mt-2"
        :model-value="defaultFeedDuration.current.value"
        :options="feedDurationOptions"
        :aria-label="t('profile.defaultFeedDuration.title')"
        layout="grid grid-cols-4 items-center gap-1.5"
        chip="px-1"
        @update:model-value="defaultFeedDuration.choose"
      />
    </div>

    <form
      class="mt-6 flex flex-col gap-4 border-t border-border pt-5"
      @submit.prevent="onSubmitPassword"
    >
      <h4 class="-mt-1 font-display text-sm font-bold">{{ t('profile.changePassword') }}</h4>
      <div>
        <label for="current-password" class="field-label">{{ t('profile.currentPassword') }}</label>
        <PasswordField
          id="current-password"
          v-model="currentPassword"
          required
          autocomplete="current-password"
        />
      </div>
      <div>
        <label for="new-password" class="field-label">{{ t('profile.newPassword') }}</label>
        <PasswordField
          id="new-password"
          v-model="newPassword"
          required
          autocomplete="new-password"
        />
      </div>
      <div>
        <label for="new-password-confirmation" class="field-label">{{
          t('profile.newPasswordConfirmation')
        }}</label>
        <PasswordField
          id="new-password-confirmation"
          v-model="newPasswordConfirmation"
          required
          autocomplete="new-password"
        />
      </div>
      <button
        v-press
        type="submit"
        :disabled="savingPassword"
        class="btn-primary save-btn"
        :class="justSavedPassword && 'is-saved'"
      >
        <span class="save-btn-label">{{ t('profile.changePassword') }}</span>
        <svg
          class="save-btn-check"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M5 13l4 4L19 7" />
        </svg>
      </button>
    </form>

    <SessionsSection :key="sheetOpenings" />

    <!-- "Tus datos": primero lo que se hace a menudo y sin riesgo (llevarse una
         copia), luego lo irreversible, plegado. Al abrir "Eliminar mi cuenta" se
         explica qué pasará en puntos separados y se ofrece descargar la copia
         justo antes, que es cuando más falta hace. -->
    <section class="mt-6 flex flex-col gap-3 border-t border-border pt-5">
      <div>
        <h4 class="font-display text-sm font-bold">{{ t('profile.yourData.title') }}</h4>
        <p class="text-xs text-text-muted">{{ t('profile.yourData.subtitle') }}</p>
      </div>

      <div class="flex flex-col gap-3 rounded-xl bg-surface-sunken p-3">
        <div class="flex items-start gap-3">
          <span
            class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface text-brand-text"
            aria-hidden="true"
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
              <path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14" />
            </svg>
          </span>
          <div class="min-w-0">
            <div class="text-sm font-semibold">{{ t('profile.yourData.exportTitle') }}</div>
            <div class="text-xs text-text-muted">{{ t('profile.yourData.exportBody') }}</div>
          </div>
        </div>
        <button
          v-press
          type="button"
          class="btn-ghost w-full border border-border bg-surface"
          :disabled="exportingData"
          @click="onExportData"
        >
          {{ exportedData ? t('profile.yourData.exportDone') : t('profile.yourData.exportAction') }}
        </button>
      </div>

      <div class="overflow-hidden rounded-xl border border-danger/40">
        <button
          v-if="!deleteOpen"
          type="button"
          class="flex w-full items-center gap-3 p-3 text-left"
          aria-expanded="false"
          @click="deleteOpen = true"
        >
          <span
            class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-danger/10 text-danger"
            aria-hidden="true"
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
              <path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" />
            </svg>
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-semibold text-danger">{{
              t('profile.yourData.deleteTitle')
            }}</span>
            <span class="block text-xs text-text-muted">{{
              t('profile.yourData.deleteSummary')
            }}</span>
          </span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="h-4 w-4 shrink-0 text-text-muted"
            aria-hidden="true"
          >
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>

        <Transition name="confirm-warn">
          <form
            v-if="deleteOpen"
            class="flex flex-col gap-3 bg-danger/5 p-3"
            @submit.prevent="onDeleteAccount"
          >
            <div class="text-sm font-semibold text-danger">
              {{ t('profile.yourData.deleteTitle') }}
            </div>
            <ul class="flex flex-col gap-2 text-xs">
              <li
                v-for="key in ['deleteOwnBabies', 'deleteSharedBabies', 'deleteIrreversible']"
                :key="key"
                class="flex items-start gap-2"
              >
                <span
                  class="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                  :class="key === 'deleteSharedBabies' ? 'bg-text-muted' : 'bg-danger'"
                  aria-hidden="true"
                ></span>
                <span>{{ t(`profile.yourData.${key}`) }}</span>
              </li>
            </ul>

            <button
              v-if="!exportedData"
              type="button"
              class="flex items-center justify-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 text-sm font-semibold"
              :disabled="exportingData"
              @click="onExportData"
            >
              {{ t('profile.yourData.deleteExportFirst') }}
            </button>
            <p v-else class="text-xs font-semibold text-text-muted">
              ✓ {{ t('profile.yourData.exportDone') }}
            </p>

            <div>
              <label for="delete-account-password" class="field-label">{{
                t('profile.yourData.deletePassword')
              }}</label>
              <PasswordField
                id="delete-account-password"
                v-model="deletePassword"
                required
                autocomplete="current-password"
              />
            </div>
            <div class="flex gap-2">
              <button type="button" class="btn-ghost flex-1" @click="onCancelDelete">
                {{ t('profile.yourData.deleteCancel') }}
              </button>
              <button
                v-press
                type="submit"
                class="btn-danger flex-1"
                :disabled="deletingAccount || !deletePassword"
              >
                {{ t('profile.yourData.deleteConfirm') }}
              </button>
            </div>
          </form>
        </Transition>
      </div>
    </section>
  </BottomSheet>
</template>

<style scoped>
.save-btn {
  position: relative;
}

.save-btn-label,
.save-btn-check {
  transition: opacity 0.15s ease;
}

.save-btn-check {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 1.1rem;
  height: 1.1rem;
  opacity: 0;
}

.save-btn-check path {
  stroke-dasharray: 20;
  stroke-dashoffset: 20;
}

.save-btn.is-saved {
  background: var(--diaper);
  animation: save-btn-pop 0.45s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.save-btn.is-saved .save-btn-label {
  opacity: 0;
}

.save-btn.is-saved .save-btn-check {
  opacity: 1;
}

.save-btn.is-saved .save-btn-check path {
  animation: save-btn-draw-check 0.35s ease 0.1s forwards;
}

@keyframes save-btn-pop {
  0% {
    transform: scale(1);
  }
  40% {
    transform: scale(0.92);
  }
  70% {
    transform: scale(1.05);
  }
  100% {
    transform: scale(1);
  }
}

@keyframes save-btn-draw-check {
  to {
    stroke-dashoffset: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .save-btn.is-saved {
    animation: none;
  }

  .save-btn.is-saved .save-btn-check path {
    animation: none;
    stroke-dashoffset: 0;
  }
}
</style>
