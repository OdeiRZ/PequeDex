import { afterEach, describe, expect, it } from 'vitest'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { apiClient, connectionErrorMessage, requestErrorMessage } from '@/lib/api'
import { i18n } from '@/i18n'

// Captura la petición que saldría, sin tocar la red.
async function sentHeaders() {
  let captured: InternalAxiosRequestConfig | undefined
  apiClient.defaults.adapter = async (config) => {
    captured = config
    return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
  }
  await apiClient.get('/ping')
  return captured!.headers
}

describe('apiClient request headers', () => {
  afterEach(() => {
    i18n.global.locale.value = 'es'
  })

  it('sends the app language so the API answers errors in it', async () => {
    i18n.global.locale.value = 'en'
    expect((await sentHeaders())['Accept-Language']).toBe('en')

    i18n.global.locale.value = 'es'
    expect((await sentHeaders())['Accept-Language']).toBe('es')
  })
})

describe('error messages', () => {
  const failed = (status?: number, data: unknown = {}) =>
    new AxiosError(
      'fallo',
      undefined,
      undefined,
      undefined,
      status === undefined ? undefined : ({ status, data } as AxiosResponse),
    )

  it('tells a connection problem from a wrong answer', () => {
    expect(connectionErrorMessage(failed())).toContain('Sin conexión')
    expect(connectionErrorMessage(failed(429))).toContain('Demasiados intentos')
    expect(connectionErrorMessage(failed(503))).toContain('El servidor no responde')
    expect(connectionErrorMessage(failed(422))).toBeNull()
    expect(connectionErrorMessage(new Error('otro'))).toBeNull()
  })

  it('uses the reason given by the API, or the fallback when there is none', () => {
    const taken = { errors: { email: ['El email ya está en uso.'] } }
    expect(requestErrorMessage(failed(422, taken), 'respaldo')).toBe('El email ya está en uso.')
    expect(requestErrorMessage(failed(403), 'respaldo')).toBe('respaldo')
    expect(requestErrorMessage(failed(), 'respaldo')).toContain('Sin conexión')
  })
})
