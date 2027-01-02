import { expect, test } from '@playwright/test'
import { createSession, signIn } from './session'

const DARK_BG = 'rgb(48, 46, 57)'

test('the chosen theme is there from the first paint, before the app starts', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() => localStorage.setItem('pequedex_theme', 'dark'))
  // Sin el código de la app: lo que se vea es lo que hay antes de que arranque.
  await page.route('**/assets/*.js', (route) => route.abort())
  await page.goto('./')

  await expect(page.locator('body')).toHaveCSS('background-color', DARK_BG)
})

test('the dark theme also reaches the controls the browser draws', async ({ page, request }) => {
  await signIn(page, await createSession(request))
  await page.addInitScript(() => localStorage.setItem('pequedex_theme', 'dark'))
  await page.goto('./')
  await page.getByRole('button', { name: /^\+ Medida/ }).click({ timeout: 45_000 })

  await expect(page.getByLabel('Fecha', { exact: true })).toHaveCSS('color-scheme', 'dark')
})
