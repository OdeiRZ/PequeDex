import type { RouteLocationNormalized } from 'vue-router'

// El enlace que se comparte para que se una otro cuidador: la raíz de la app con el
// código en el fragmento (`/#invitacion=ABCD1234`). En el fragmento y no en la query
// porque el navegador no lo manda al servidor: no queda en registros ajenos ni lo ve
// quien genera la vista previa del mensaje. Y la raíz, porque las demás rutas de GitHub
// Pages responden 404 y se quedan sin esa vista previa.
const PARAM = 'invitacion'

export function inviteHash(code: string): string {
  return `#${new URLSearchParams({ [PARAM]: code })}`
}

export function inviteCodeFromHash(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, '')).get(PARAM)?.trim() || null
}

/** También `?invite_code=`, el formato de los enlaces compartidos hasta ahora. */
export function inviteCodeFrom(
  route: Pick<RouteLocationNormalized, 'hash' | 'query'>,
): string | null {
  const { invite_code: legacy } = route.query
  return inviteCodeFromHash(route.hash) ?? (typeof legacy === 'string' && legacy ? legacy : null)
}
