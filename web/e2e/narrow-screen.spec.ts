import { expect, test, type Locator } from '@playwright/test'
import { API_URL } from './constants'
import { createSession, signIn } from './session'

// En un móvil estrecho nada se sale de la pantalla, se corta ni se pisa. Con 320 px los
// nombres de las vacunas quedaban debajo de su fecha, y con 360 px las horas de sueño del
// resumen se leían "14,…".
const SLOW_FIRST_LOAD_MS = 45_000
// Ancha a propósito, y la misma en Windows y en el Linux de la CI: con la del sistema, que
// cambia de un equipo a otro, la prueba pasaría en un sitio y fallaría en otro.
const WIDE_FONT = "* { font-family: Verdana, 'DejaVu Sans', sans-serif !important }"
const SCREENS = ['./', './estadisticas', './vacunas', './contracciones', './sonidos']

/** Los textos que no caben en su propia caja. */
const cut = (texts: Locator) =>
  texts.evaluateAll((elements) =>
    elements
      .filter((element) => element.scrollWidth > element.clientWidth + 1)
      .map((element) => element.textContent?.trim()),
  )

test('nothing spills over, is cut or overlaps on a narrow phone', async ({ page, request }) => {
  test.setTimeout(90_000)
  page.setDefaultTimeout(20_000)
  const session = await createSession(request)
  const url = `${API_URL}/babies/${session.babyId}`
  const headers = session.authHeaders
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  for (const response of [
    await request.put(`${url}/vaccinations/settings`, {
      data: { vaccinations_enabled: true, region: 'madrid' },
      headers,
    }),
    await request.post(`${url}/temperatures`, {
      data: { celsius: 38.2, method: 'axila', measured_at: ago(30) },
      headers,
    }),
    await request.post(`${url}/sleeps`, {
      data: { started_at: ago(20), ended_at: ago(5) },
      headers,
    }),
    await request.post(`${url}/contractions`, {
      data: { started_at: ago(10), ended_at: ago(9), intensity: 2 },
      headers,
    }),
  ]) {
    expect(response.ok(), await response.text()).toBeTruthy()
  }
  await signIn(page, session)
  await page.setViewportSize({ width: 320, height: 640 })

  for (const screen of SCREENS) {
    await page.goto(screen)
    await page.addStyleTag({ content: WIDE_FONT })
    await expect(page.locator('main h1').first()).toBeAttached({ timeout: SLOW_FIRST_LOAD_MS })
    await expect(page.getByText('Cargando...')).toHaveCount(0)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width, screen).toBeLessThanOrEqual(320)

    if (screen === './vacunas') {
      const names = page.locator('button .font-semibold', { hasText: /\p{L}/u })
      await expect(names.first()).toBeVisible()
      expect(await cut(names)).toEqual([])
    }
    if (screen === './contracciones') {
      const row = page.getByRole('button', { name: /01:00/ })
      await expect(row).toBeVisible()
      expect(await cut(row)).toEqual([])
    }
    if (screen === './') {
      // La cifra más ancha que puede salir, sin depender de la hora a la que se pruebe.
      const hours = page.getByTestId('summary-value').nth(1)
      await expect(hours).toBeVisible()
      await hours.evaluate((element) => (element.textContent = '14,5 h'))
      expect(await cut(hours)).toEqual([])
    }
  }
})
