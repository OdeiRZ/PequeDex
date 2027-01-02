import { afterEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import {
  apiClient,
  clearStoredToken,
  connectionErrorMessage,
  getStoredToken,
  requestErrorMessage,
  storeToken,
} from '@/lib/api'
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

describe('the session', () => {
  it('cancels what was still on its way when it is closed', async () => {
    storeToken('uno')
    apiClient.defaults.adapter = (config) =>
      new Promise((_, reject) => {
        const signal = config.signal as AbortSignal
        signal.addEventListener('abort', () =>
          reject(new AxiosError('cortada', 'ERR_CANCELED', config)),
        )
      })
    const request = apiClient.get('/babies')
    await Promise.resolve()

    clearStoredToken()

    await expect(request).rejects.toMatchObject({ code: 'ERR_CANCELED' })
  })

  it('is not closed by a late 401 of the previous one', async () => {
    setActivePinia(createPinia())
    const unauthorized = (swapTo?: string) => async (config: InternalAxiosRequestConfig) => {
      if (swapTo) storeToken(swapTo)
      const response = { status: 401, data: {}, config } as AxiosResponse
      throw new AxiosError('401', undefined, config, undefined, response)
    }
    storeToken('uno')
    apiClient.defaults.adapter = unauthorized('dos')
    await expect(apiClient.get('/babies')).rejects.toThrow()
    expect(getStoredToken()).toBe('dos')

    apiClient.defaults.adapter = unauthorized()
    await expect(apiClient.get('/babies')).rejects.toThrow()
    expect(getStoredToken()).toBeNull()
  })
})
