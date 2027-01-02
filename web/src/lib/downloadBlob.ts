/** Guarda un fichero generado por la API con el nombre dado. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Safari empieza a leerlo después del clic: liberarlo en el acto dejaba la descarga a medias.
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
