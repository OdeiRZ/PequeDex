/** Minutos estándar del selector de duración de una toma al pecho. */
export const FEED_DURATION_OPTIONS = [5, 10, 15, 20, 30, 45]

/** "5 min"... y "45+ min" la última: un cajón abierto, no una lectura exacta. */
export function feedDurationLabel(minutes: number): string {
  return minutes === Math.max(...FEED_DURATION_OPTIONS) ? `${minutes}+ min` : `${minutes} min`
}

/** Tope de lo que "Finalizar" calcula: una toma olvidada y finalizada al día
 * siguiente no puede guardar 24 h de duración. */
export const MAX_FEED_MINUTES = 120

/**
 * Duración que guarda "Finalizar" a partir de lo transcurrido desde el inicio.
 * Hasta la última franja del selector se redondea hacia arriba a la franja
 * más próxima (nadie cronometró el minuto exacto); por encima ya no hay franja
 * que lo represente ("45+"), así que se usa el tiempo real, en minutos
 * enteros, en vez de recortarlo a 45 y perder el resto. Con tope en
 * MAX_FEED_MINUTES.
 */
export function feedMinutesForElapsed(elapsedMinutes: number): number {
  const elapsed = Math.max(elapsedMinutes, 0)
  const top = Math.max(...FEED_DURATION_OPTIONS)
  if (elapsed <= top) return FEED_DURATION_OPTIONS.find((option) => elapsed <= option) ?? top

  return Math.min(Math.round(elapsed), MAX_FEED_MINUTES)
}
