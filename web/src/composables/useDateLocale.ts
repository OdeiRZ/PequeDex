import { computed, type ComputedRef } from 'vue'
import { useI18n } from 'vue-i18n'

/** El locale completo con el que se formatean fechas y números según el idioma de la app. */
export function useDateLocale(): ComputedRef<'es-ES' | 'en-GB'> {
  const { locale } = useI18n()
  return computed(() => (locale.value === 'es' ? 'es-ES' : 'en-GB'))
}
