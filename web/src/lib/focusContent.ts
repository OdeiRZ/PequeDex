/** Lleva el foco al título de la pantalla. Al cambiar de ruta, el enlace que se ha tocado
 * desaparece y el foco se quedaría en la nada: un lector de pantalla no diría nada y Tab
 * empezaría otra vez por la cabecera. */
export function focusContent(): void {
  const main = document.querySelector('main')
  // La pantalla ya lo ha puesto donde le conviene (p. ej. en un campo).
  if (!main || main.contains(document.activeElement)) return

  const target = main.querySelector<HTMLElement>('h1') ?? main
  target.tabIndex = -1
  target.focus({ preventScroll: true })
}
