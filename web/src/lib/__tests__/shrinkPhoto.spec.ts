import { afterEach, describe, expect, it, vi } from 'vitest'
import { shrinkPhoto } from '@/lib/shrinkPhoto'

const photo = new File(['original'], 'IMG_1234.PNG', { type: 'image/png' })

function decodesTo(width: number, height: number) {
  vi.stubGlobal('createImageBitmap', async () => ({ width, height, close: vi.fn() }))
}

describe('shrinkPhoto', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('reduces a 50 megapixel photo and uploads it as JPEG', async () => {
    decodesTo(8160, 6120)
    let size = ''
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
      this: HTMLCanvasElement,
      done,
      type,
    ) {
      size = `${this.width}x${this.height}`
      done(new Blob(['reducida'], { type }))
    })

    const result = await shrinkPhoto(photo)

    expect(size).toBe('2048x1536')
    expect(result).toMatchObject({ name: 'IMG_1234.jpg', type: 'image/jpeg' })
  })

  it('leaves alone a small photo, and one the browser cannot open', async () => {
    decodesTo(1200, 800)
    expect(await shrinkPhoto(photo)).toBe(photo)

    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('formato')))
    expect(await shrinkPhoto(photo)).toBe(photo)
  })
})
