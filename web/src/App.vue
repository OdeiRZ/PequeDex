<script setup lang="ts">
import { computed, onMounted, onUnmounted, shallowRef, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView, useRoute } from 'vue-router'
import { apiClient } from '@/lib/api'
import { startBackgroundSync, type BackgroundSync } from '@/lib/backgroundSync'
import { focusContent } from '@/lib/focusContent'
import { watchOtherTabs } from '@/lib/otherTabs'
import { whenIdle } from '@/lib/whenIdle'
import { useAuthStore } from '@/stores/auth'
import { useBabiesStore } from '@/stores/babies'
import { usePendingWritesStore } from '@/stores/pendingWrites'
import { useToastStore } from '@/stores/toast'
import { useUiStore } from '@/stores/ui'
import AppHeader from '@/components/AppHeader.vue'
import EmailVerificationBanner from '@/components/EmailVerificationBanner.vue'
import UpdateBanner from '@/components/UpdateBanner.vue'
import ToastNotification from '@/components/ToastNotification.vue'

const auth = useAuthStore()
const route = useRoute()

// A stored token survives a reload, but the user object it belongs to
// doesn't - without this, the header's name only ever appears if the
// session happened to pass through a view that fetched it itself, staying
// blank on a reload/deep link landing anywhere else. Lives here, at the
// root, so it runs once regardless of which page that turns out to be.
// Siempre se pide (aunque ya haya un usuario guardado en la foto del
// Dashboard, lib/snapshot.ts): lo pintado al abrir puede estar desfasado.
onMounted(() => {
  if (auth.isAuthenticated) {
    // Lo cambiado sin conexión y aún sin subir se pone encima de lo guardado en
    // el móvil, por si la foto se hizo antes de ese cambio.
    auth.reapplyPending()
    useBabiesStore().reapplyPendingWrites()
    auth.fetchCurrentUser()
  }
})

// Envío de lo pendiente (la cola sin conexión) desde TODA la app, no solo con
// la pantalla de inicio abierta: reintentos cortos, sonda previa y reintento
// inmediato al volver la conexión o la app (lib/backgroundSync.ts).
const babies = useBabiesStore()
const toast = useToastStore()
const { t, locale } = useI18n()
const pendingWrites = usePendingWritesStore()
const pendingCount = computed(
  () => babies.offlineQueue.length + babies.offlineUpdates.length + pendingWrites.count,
)
let sync: BackgroundSync | null = null

function stopSync() {
  sync?.stop()
  sync = null
}

watch(
  () => auth.isAuthenticated,
  (loggedIn) => {
    stopSync()
    if (!loggedIn) return
    sync = startBackgroundSync({
      pendingCount: () => pendingCount.value,
      flush: async () => {
        await babies.whenFlushIdle()
        const logs = await babies.flushOfflineQueue()
        const changes = await pendingWrites.flush(apiClient)
        return { sent: logs.sent + changes.sent }
      },
      abortStuck: (minAgeMs) => babies.abortStuckFlush(minAgeMs),
      onSent: (count) => toast.show(t('offline.sent', { count }, count)),
    })
  },
  { immediate: true },
)

// Algo nuevo en la cola: se asegura un reintento si el primer envío no llega.
watch(pendingCount, (now, before) => {
  if (now > before) sync?.notifyPending()
})

// Un registro que el servidor rechaza al enviarlo por detrás (p. ej. una fecha que ya
// no es válida) puede llegar cuando quien lo guardó ya está en otra pantalla: se avisa
// desde aquí, no solo con la de inicio abierta.
watch(
  () => babies.rejectedNotice,
  (now, before) => {
    const count = now - before
    if (count > 0) toast.show(t('offline.rejected', { count }, count), 'error')
  },
)

// Lo que el servidor rechaza de los cambios enviados por detrás (ver
// stores/pendingWrites.ts) ya no se corresponde con lo pintado: se avisa y se
// vuelve a leer lo guardado. Sin condicional: en el servidor no ha cambiado nada, y un
// 304 dejaría en pantalla el cambio que acaba de rechazar.
watch(
  () => pendingWrites.rejectedNotice,
  (now, before) => {
    const count = now - before
    if (count <= 0) return
    toast.show(t('offline.rejected', { count }, count), 'error')
    void auth.fetchCurrentUser()
    babies.bootstrapEtag = null
    void babies.fetchBootstrap().catch(() => {})
  },
)

onUnmounted(stopSync)

// "Tu cuenta" va en su propio fichero: para pintar la app no hace falta. Se pide en el
// primer rato libre, o al tocar el avatar si llega antes.
const ui = useUiStore()
const accountSheet = shallowRef<Component | null>(null)

async function loadAccountSheet() {
  accountSheet.value ??= (await import('@/components/AccountSheet.vue')).default
}

onMounted(() => whenIdle(() => void loadAccountSheet().catch(() => {})))

watch(
  () => ui.accountSheetOpen,
  (open) => {
    if (!open) return
    loadAccountSheet().catch(() => {
      ui.closeAccountSheet()
      toast.show(t('common.downloadError'), 'error')
    })
  },
)

// Cada pantalla con su título: es lo que se lee en la pestaña y en el historial, y lo
// primero que dice un lector de pantalla.
watch(
  [() => route.meta.title, locale],
  ([title]) => {
    document.title = title ? `${t(title)} · PequeDex` : 'PequeDex'
  },
  { immediate: true },
)

// `post`: con la pantalla nueva ya pintada. Al abrir la app no hay nada que mover.
watch(
  () => route.name,
  (_now, before) => {
    if (before) focusContent()
  },
  { flush: 'post' },
)

// Con otra pestaña abierta: la cola es la misma para las dos. Si allí se cerró la sesión
// (o entró otra cuenta), esta se recarga: lo que enseña ya no es de quien la usa.
onUnmounted(
  watchOtherTabs({
    currentToken: () => auth.token,
    onQueues: () => babies.reloadQueues(),
    onWrites: () => pendingWrites.reload(),
    onSession: () => window.location.reload(),
  }),
)

// Sin <Transition> en el RouterView, a propósito. Antes había una con un
// fundido de entrada, y se dejó una vista antigua viva cada vez que se
// cambiaba de ruta (comprobado en producción: 1 -> 4 <main> tras seis
// navegaciones, también con `mode="out-in"`, que además llegó a dejar la
// pantalla en blanco). La causa: <Transition> solo sabe animar y retirar un
// elemento raíz, y varias vistas (Dashboard, Contracciones) tienen una raíz de
// varios nodos (<main> más hojas inferiores y visores como hermanos). La
// vista que salía no se desmontaba nunca: seguía en el DOM con sus
// temporizadores de sondeo funcionando, y salía un segundo <main> (que un
// lector de pantalla anuncia como otra página).
//
// Ahora Vue desmonta la vista anterior en el acto y el fundido de entrada es
// una animación CSS sobre `main` (ver `route-enter` en base.css), que no
// depende de gestionar la salida.
</script>

<template>
  <div class="relative mx-auto flex min-h-screen max-w-md flex-col overflow-x-clip bg-bg text-text">
    <!-- Solo se ve al llegar con el teclado. -->
    <a
      href="#contenido"
      class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-xl focus:bg-surface focus:px-4 focus:py-3 focus:font-semibold focus:shadow-lg"
      @click.prevent="focusContent"
      >{{ t('common.skipToContent') }}</a
    >
    <!-- Not shown on WelcomeView - it carries its own "Iniciar sesión"
         pill and brand mark over the animated hero, and the sticky
         header's own bg-bg bar would clip that background at the top of
         the screen. -->
    <AppHeader v-if="route.name !== 'welcome'" />
    <UpdateBanner />
    <EmailVerificationBanner />
    <RouterView />
    <ToastNotification />
    <!-- Mounted here, not inside any one view, so the "Tu cuenta" link
         in AppHeader (also global) works from every route - it used to
         live only in DashboardView.vue, so it silently did nothing from
         /contracciones or any other page. -->
    <component :is="accountSheet" v-if="auth.user && accountSheet" />
  </div>
</template>
