import { expect, test } from '@playwright/test'
import { API_URL } from './constants'
import { createSession, signIn } from './session'

// El enlace de invitación (lib/inviteLink.ts) de principio a fin: lo abre quien no tiene
// cuenta y quien ya la tiene, y los dos acaban cuidando del mismo bebé. De paso, el
// título de la pestaña y el foco al cambiar de pantalla, que solo se ven en un navegador.

test('an invite link signs up a new caregiver straight into the diary', async ({
  page,
  request,
}) => {
  const inviter = await createSession(request)
  const baby = await request.get(`${API_URL}/babies/${inviter.babyId}`, {
    headers: inviter.authHeaders,
  })
  const code: string = (await baby.json()).data.invite_code
  await page.addInitScript(() => localStorage.setItem('pequedex_locale', 'es'))

  await page.goto(`./#invitacion=${code}`)
  await expect(page).toHaveURL(/\/register#invitacion=/)
  await expect(page).toHaveTitle('Crear cuenta · PequeDex')
  await expect(page.getByText('Te han invitado a cuidar de un bebé')).toBeVisible()
  await expect(page.getByLabel('Código de invitación (opcional)')).toHaveValue(code)

  await page.getByLabel('Nombre').fill('Segundo cuidador')
  await page.getByLabel('Email').fill(`e2e-invite-${Date.now()}@example.test`)
  await page.getByLabel('Contraseña', { exact: true }).fill('prueba-e2e-123')
  await page.getByLabel(/Confirma|Repite/).fill('prueba-e2e-123')
  await page.getByRole('button', { name: 'Crear cuenta' }).click()

  await expect(page.getByText('Bebé E2E').first()).toBeVisible()
  await expect(page).toHaveTitle('PequeDex')
})

test('an invite link lets someone with an account join, and navigating moves the focus', async ({
  page,
  request,
}) => {
  const inviter = await createSession(request)
  const url = `${API_URL}/babies/${inviter.babyId}`
  await request.put(url, { data: { name: 'Leo' }, headers: inviter.authHeaders })
  const baby = await request.get(url, { headers: inviter.authHeaders })
  const code: string = (await baby.json()).data.invite_code

  await signIn(page, await createSession(request))
  await page.goto(`./#invitacion=${code}`)
  const sheet = page.getByRole('dialog', { name: 'Te han invitado a cuidar de un bebé' })
  await expect(sheet.getByLabel('Código de invitación')).toHaveValue(code)
  expect(new URL(page.url()).hash).toBe('')
  await sheet.getByRole('button', { name: 'Unirme' }).click()
  await expect(page.getByText('Hoy con Leo')).toBeVisible()

  await page.getByRole('link', { name: /Estadísticas/ }).click()
  await expect(page).toHaveTitle('Estadísticas · PequeDex')
  await expect(page.getByRole('heading', { level: 1, name: 'Estadísticas' })).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
})
