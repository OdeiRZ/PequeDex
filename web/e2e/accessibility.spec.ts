import AxeBuilder from '@axe-core/playwright'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { API_URL } from './constants'
import { createSession, signIn, type Session } from './session'

// Accesibilidad (WCAG 2.1 AA) de las pantallas principales y de las hojas que
// más se usan, en tema claro y oscuro, con axe en un Chrome real. La auditoría
// del 2026-11-08 encontró a mano contrastes insuficientes que ninguna prueba
// veía; esta los habría parado. Si falla, el mensaje dice qué regla, dónde y
// con qué colores.
const SLOW_FIRST_LOAD_MS = 45_000
const OPEN_SHEET = 'div:not([inert]) > [role="dialog"]'
// Sin transiciones ni animaciones: axe tiene que medir los colores finales, no
// los de mitad de un fundido (la CI, más lenta, llegó a medir un botón a medio
// cambiar de color justo al abrirse "Tu cuenta").
const NO_MOTION =
  '*, *::before, *::after { transition: none !important; animation: none !important; }'
const SCREENS = ['./', './estadisticas', './vacunas', './contracciones', './sonidos']

// Con una hoja abierta, solo la hoja: lo de detrás está atenuado e inerte.
async function violations(page: Page, only?: string): Promise<string[]> {
  await page.addStyleTag({ content: NO_MOTION })
  const builder = new AxeBuilder({ page })
  if (only) builder.include(only)
  const result = await builder.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()

  return result.violations.flatMap((violation) =>
    violation.nodes.map((node) => {
      const data = node.any[0]?.data as
        { fgColor?: string; bgColor?: string; contrastRatio?: number } | undefined
      const colors = data?.fgColor
        ? ` (${data.fgColor} sobre ${data.bgColor} = ${data.contrastRatio})`
        : ''
      return `${violation.id}: ${node.target.join(' ')}${colors}`
    }),
  )
}

/** Un bebé con un poco de todo: sin registros, media pantalla no llega a pintarse. */
async function fillDiary(request: APIRequestContext, { babyId, authHeaders }: Session) {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
  const day = (days: number) => ago(days * 24).slice(0, 10)
  const posts: [string, Record<string, unknown>][] = [
    ['feeds', { type: 'pecho', side: 'izquierdo', milk_type: 'leche', started_at: ago(3) }],
    ['feeds', { type: 'biberon', amount_ml: 90, started_at: ago(6), notes: 'Con hipo' }],
    ['sleeps', { started_at: ago(5), ended_at: ago(4) }],
    ['diaper-changes', { type: 'sucio', residue_color: 'meconio', changed_at: ago(2) }],
    ['temperatures', { celsius: 38.2, method: 'axila', measured_at: ago(1) }],
    ['milestones', { title: 'Primera sonrisa', achieved_at: ago(30) }],
    ['checkups', { scheduled_at: ago(200), reason: 'Revisión del mes', notes: 'Todo bien' }],
    ['checkups', { scheduled_at: ago(-200), reason: 'Revisión de los 2 meses' }],
    ...[2, 9, 16, 23].map((days, index): [string, Record<string, unknown>] => [
      'growth-measurements',
      { measured_at: day(days), weight_grams: 4400 - index * 200, height_cm: 54 - index },
    ]),
  ]
  const url = `${API_URL}/babies/${babyId}`
  const headers = authHeaders
  const responses = [
    await request.put(`${url}/vaccinations/settings`, {
      data: { vaccinations_enabled: true, region: 'madrid' },
      headers,
    }),
    await request.put(`${url}/vitamin-d-schedule`, {
      data: { enabled: true, start_date: day(10), end_date: day(-300) },
      headers,
    }),
  ]
  for (const [path, data] of posts) {
    responses.push(await request.post(`${url}/${path}`, { data, headers }))
  }
  for (const response of responses) {
    expect(response.ok(), `${response.url()} ${await response.text()}`).toBeTruthy()
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`main screens pass axe in the ${scheme} theme`, async ({ page, request }) => {
    test.setTimeout(150_000)
    const session = await createSession(request)
    await fillDiary(request, session)
    await signIn(page, session)
    await page.emulateMedia({ colorScheme: scheme })

    const found: string[] = []
    for (const screen of SCREENS) {
      await page.goto(screen)
      await expect(page.locator('main')).toBeVisible({ timeout: SLOW_FIRST_LOAD_MS })
      await page.waitForLoadState('networkidle')
      found.push(...(await violations(page)).map((v) => `${screen} → ${v}`))
    }

    expect(found).toEqual([])
  })

  test(`the sheets pass axe in the ${scheme} theme`, async ({ page, request }) => {
    test.setTimeout(150_000)
    page.setDefaultTimeout(20_000)
    const session = await createSession(request)
    await fillDiary(request, session)
    await signIn(page, session)
    await page.emulateMedia({ colorScheme: scheme })

    await page.goto('./')
    const found: string[] = []
    await page.getByRole('button', { name: /^Hoy con/ }).click({ timeout: SLOW_FIRST_LOAD_MS })
    await page.getByRole('button', { name: 'Generar otro' }).click()
    found.push(...(await violations(page)).map((v) => `invitación → ${v}`))

    const openers = [
      /^\+ Toma/,
      /^\+ Sueño/,
      /^\+ Pañal/,
      /^\+ Hito/,
      /^\+ Medida/,
      // La tarjeta de temperatura (por defecto no está en la barra de abajo).
      /^\+ Añadir$/,
      'Ajustes del bebé',
      'Tu cuenta',
    ]
    for (const name of openers) {
      await page.getByRole('button', { name }).last().click({ timeout: SLOW_FIRST_LOAD_MS })
      await expect(page.locator(OPEN_SHEET)).toHaveCount(1)
      if (name === 'Tu cuenta') {
        await page.getByRole('button', { name: /Sesiones abiertas/ }).click()
        await expect(page.getByText('Este dispositivo')).toBeVisible()
      }
      found.push(...(await violations(page, OPEN_SHEET)).map((v) => `hoja "${name}" → ${v}`))
      await page.keyboard.press('Escape')
      await expect(page.locator(OPEN_SHEET)).toHaveCount(0)
    }

    // El visor de hitos no es una hoja: ocupa toda la pantalla.
    await page.getByRole('button', { name: 'Primera sonrisa' }).first().click()
    const viewer = '[role="dialog"][aria-label="Primera sonrisa"]'
    await expect(page.locator(viewer)).toBeVisible()
    found.push(...(await violations(page, viewer)).map((v) => `visor de hitos → ${v}`))

    expect(found).toEqual([])
  })

  test(`the sheets of the other screens pass axe in the ${scheme} theme`, async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000)
    page.setDefaultTimeout(20_000)
    const session = await createSession(request)
    await fillDiary(request, session)
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
    await request.post(`${API_URL}/babies/${session.babyId}/contractions`, {
      data: { started_at: ago(10), ended_at: ago(9), intensity: 1 },
      headers: session.authHeaders,
    })
    await signIn(page, session)
    await page.emulateMedia({ colorScheme: scheme })

    const found: string[] = []
    const sheet = page.locator(OPEN_SHEET)
    const check = async (name: string) => {
      await expect(sheet).toHaveCount(1)
      found.push(...(await violations(page, OPEN_SHEET)).map((v) => `${name} → ${v}`))
    }

    // Añadir un bebé, pregunta a pregunta.
    await page.goto('./')
    await page
      .getByRole('button', { name: 'Ajustes del bebé' })
      .last()
      .click({ timeout: SLOW_FIRST_LOAD_MS })
    await page.getByRole('button', { name: 'Añadir bebé' }).click()
    await expect(page.getByRole('heading', { name: '¿Cómo se llama tu bebé?' })).toBeVisible()
    await check('bebé nuevo: nombre')
    await sheet.getByRole('button', { name: 'Siguiente' }).click()
    await expect(page.getByRole('heading', { name: '¿Ya ha nacido?' })).toBeFocused()
    await page.getByRole('button', { name: 'Ya ha nacido' }).click()
    await check('bebé nuevo: fecha')
    await sheet.getByRole('button', { name: 'Siguiente' }).click()
    await check('bebé nuevo: sexo')
    await sheet.getByRole('button', { name: 'Siguiente' }).click()
    await check('bebé nuevo: final')

    await page.goto('./vacunas')
    await page
      .getByRole('button', { name: /Revisión del mes/ })
      .click({ timeout: SLOW_FIRST_LOAD_MS })
    await page.getByRole('button', { name: 'Eliminar revisión' }).click()
    await check('revisión, a punto de borrarla')

    await page.goto('./contracciones')
    await page.getByRole('button', { name: /01:00/ }).click({ timeout: SLOW_FIRST_LOAD_MS })
    await check('contracción')

    await page.goto('./estadisticas')
    await page.getByRole('button', { name: 'Descargar PDF' }).click({ timeout: SLOW_FIRST_LOAD_MS })
    await check('descargar PDF')

    expect(found).toEqual([])
  })

  test(`the screens before logging in pass axe in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const found: string[] = []
    for (const screen of ['./bienvenida', './login', './register', './forgot-password']) {
      await page.goto(screen)
      await expect(page.locator('h1, main p').first()).toBeVisible({ timeout: SLOW_FIRST_LOAD_MS })
      found.push(...(await violations(page)).map((v) => `${screen} → ${v}`))
    }
    expect(found).toEqual([])
  })
}
