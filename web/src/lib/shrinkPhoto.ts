// Las fotos de los móviles actuales (24 o 50 megapíxeles) no caben en la memoria del
// servidor, que las rechazaba. Se reducen aquí antes de subirlas: el servidor las deja en
// 1600 px de todos modos (PhotoProcessor en el API), y además se suben mucho antes.

/** Algo más que lo que guarda el servidor, para que su reducción final siga siendo nítida. */
const MAX_SIDE = 2048
const MAX_BYTES = 4 * 1024 * 1024
const JPEG_QUALITY = 0.9

/** La foto reducida, o la misma si ya es pequeña o el navegador no sabe abrirla (y
 * entonces decide el servidor). */
export async function shrinkPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= MAX_BYTES) return file

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d')
    if (!context) return file
    // JPEG no tiene transparencia: sin este fondo, la de un PNG saldría negra.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    )
    if (!blob) return file
    return new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}
