/** Deja una tarea para el primer rato libre tras pintar. Safari aún no sabe decir cuándo es:
 * ahí, un momento después. */
export function whenIdle(task: () => void): void {
  if ('requestIdleCallback' in window) window.requestIdleCallback(task, { timeout: 2000 })
  else setTimeout(task, 300)
}
