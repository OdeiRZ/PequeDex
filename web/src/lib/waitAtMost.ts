/** Espera a `promise` como mucho `ms`: devuelve true si terminó a tiempo, false
 * si se agotó el margen (la promesa sigue su curso). Un rechazo cuenta como
 * terminada: quien la use ya trata el error por su cuenta. */
export async function waitAtMost(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
