# PequeDex Web

SPA en Vue 3 (Composition API, Pinia, Vue Router, TypeScript) para
[PequeDex](../README.md). Consume la [API](../api/README.md) por HTTP con
un token Bearer guardado en `localStorage`.

## Instalación

```bash
npm install
cp .env.example .env.local   # ajusta VITE_API_URL si la API no corre en localhost:8000
npm run dev
```

## Scripts

```bash
npm run dev          # servidor de desarrollo
npm run build         # type-check (vue-tsc) + build de producción
npm run lint          # ESLint (con --fix)
npm run format         # Prettier (con --write)
npm run test:unit      # Vitest
```

El CI corre estos cuatro por separado en el job de frontend, y el de
formato en modo comprobación (`npx prettier --check src/`, sin
`--write`) — a diferencia de `npm run format`, ese falla si algo no
está ya formateado en vez de arreglarlo. Antes de hacer push conviene
correr `npm run format` (o el `--check` directamente) además de
`build`/`lint`/`test:unit`: el CI ya falló una vez por esto exactamente
porque la verificación local solo cubría los otros tres.

### `npm audit` limpio (dependencias de desarrollo incluidas)

`npm audit` se mantiene en 0, con y sin `--omit=dev` (el CI y `scripts/verify.ps1`
solo comprueban producción, pero el de desarrollo también está limpio):

- **`braces` ≤ 3.0.3** ("stack-exhaustion denial of service", GHSA-vfj7-8cjw-p6xm):
  no tenía versión corregida; llegaba por `@vue/eslint-config-typescript` →
  `fast-glob` → `micromatch` → `braces` (4 avisos que eran uno). Se quitó la
  causa: `eslint.config.ts` usa `typescript-eslint` y `vue-eslint-parser`
  directamente (ese paquete solo añadía este cableado) y
  `@vue/eslint-config-typescript` ya no es dependencia. Se comprobó que el lint
  sigue marcando `any` y variables sin usar en `.ts` y en `.vue`, y que la
  plantilla del service worker (`sw/`) sigue ignorada.
- **`follow-redirects` 1.16.0** (cabeceras con credenciales entre redirecciones;
  llega por axios y solo se usa en Node, no en el navegador) → 1.16.1 con
  `npm audit fix`.

## Estructura relevante

- `src/lib/api.ts` — instancia de axios con interceptor que añade el token
  Bearer a cada petición, y cierra sesión automáticamente ante un 401.
  `extractValidationMessage()` — bug real reportado en vivo: los
  formularios de registro rápido (toma/sueño/pañal/medida/hito) y la
  edición de contracciones capturaban cualquier fallo del guardado con
  un `catch` sin distinguir causa, y siempre mostraban el mismo toast
  fijo de "revisa tu conexión", tanto si era una caída de red real
  como si el backend había rechazado los datos por una validación real
  (la hora de fin anterior a la de inicio, por ejemplo) - el backend ya
  devuelve un mensaje concreto por campo (ver `api/README.md`), pero se
  descartaba sin más. Esta función devuelve el primer mensaje de campo
  de una respuesta 422 (o `null` si el error no es un 422, para que el
  `catch` de cada formulario siga usando su fallback genérico en los
  casos que sí son de conexión).
- `src/stores/auth.ts` — sesión (usuario + token), registro/login/logout, y
  restauración de sesión al recargar la página. También datos
  personales, cambio de contraseña y foto de perfil (`updateProfile`/
  `updatePassword`/`uploadAvatar`/`removeAvatar`) — mismo patrón que
  MIRA MarketLens, pero la foto se guarda como `data:` URI en una
  columna de `users`, no en disco (ver `api/README.md`).
- **`UserAvatar.vue`** — foto de perfil circular (`object-fit: cover`,
  a diferencia del `UserLogo.vue` de MIRA MarketLens, que no recorta
  porque un logo de empresa no es necesariamente cuadrado); sin foto,
  un círculo con la inicial del nombre sobre `--brand` — que ya
  reacciona solo al tema según el sexo del bebé (ver más abajo), así
  que el avatar "combina" gratis con el resto de la app.
- `src/App.vue` — al montar la app, si hay un token guardado pero no un
  `user` en memoria (recarga de página), pide `/api/user` una sola vez
  desde la raíz — vive ahí para que funcione sin importar en qué pantalla
  aterrice la recarga, no solo en el dashboard.
- `src/views/{Login,Register}View.vue` — formularios con la identidad
  visual del proyecto, probados de punta a punta contra la API real. El
  registro muestra la causa concreta del fallo (email ya registrado,
  contraseña, límite de intentos, servidor o conexión), no un mensaje único.
- `src/stores/babies.ts` — el bebé del usuario (crear/unirse por código),
  su línea temporal combinada, y CRUD completo de tomas/sueño/pañales
  (`updateFeed`/`updateSleep`/`updateDiaperChange` reutilizan el mismo
  tipo de payload que su `create*`, igual que ya hace el backend - ver
  la nota de `UpdateFeedRequest` en `api/README.md`). Cada acción de
  crear/editar/borrar vuelve a pedir la línea temporal entera en vez de
  tocar el array local a mano — el otro cuidador puede haber añadido
  algo entre medias, y el sondeo (ver más abajo) va a traer esa misma
  lista de todos modos. Mismo patrón para crecimiento e hitos (listas
  propias, no mezcladas en la línea temporal): crear/borrar vuelve a
  pedir la lista entera. `createMilestone()` construye un `FormData` a
  mano en vez de mandar JSON porque la foto es un archivo real, no una
  URL. Esa foto y la de perfil se reducen antes en el móvil (`lib/shrinkPhoto.ts`,
  2048 px como máximo, en JPEG): las de 24 y 50 megapíxeles no cabían en la memoria
  del servidor, que las rechazaba. Si el navegador no sabe abrirla se envía tal cual.
- **Cambiar de bebé con una carga a medias**: cada respuesta se pinta solo si el bebé
  por el que se preguntó sigue siendo el activo (`getForCurrentBaby()`); si no, los datos
  de uno quedaban bajo el nombre del otro.
- **Varios bebés por cuidador** (`babies.ts`, `src/lib/activeBaby.ts`)
  — el backend ya soportaba esto (`baby_user` es muchos-a-muchos), el
  hueco estaba en el frontend: `fetchCurrent()` cogía siempre
  `data[0]`. Ahora guarda la lista completa en `babies` y cuál está
  activo en `current`, restaurado desde `localStorage`
  (`pequedex_active_baby`, mismo patrón que la preferencia de idioma en
  `i18n.ts`) si ese bebé sigue entre los suyos - no siempre el primero,
  por si el orden cambia. `switchBaby()` solo cambia `current`; quien
  llama (`onSwitchBaby()` en `DashboardView.vue`) es responsable de
  recargar los datos propios del bebé (`loadBabyData()`), igual que ya
  hacía tras `create()`/`join()`. El selector en sí
  (`DashboardView.vue`, fila de chips sobre la cabecera) solo se
  renderiza con más de un bebé — cero cambio visual para el caso normal
  de uno solo. "Añadir otro bebé" (en los ajustes del bebé activo) abre
  una hoja con los mismos formularios de crear/unirse del onboarding
  inicial (`onCreateBaby()`/`onJoinBaby()` reutilizados tal cual, con un
  `closeSheet()` añadido que no hace nada cuando se llaman desde la
  pantalla de onboarding, donde no hay ninguna hoja abierta).
- `src/views/DashboardView.vue` — onboarding (crear un bebé o unirse con
  código) cuando el usuario no tiene ninguno todavía, y si ya lo tiene:
  botones de registro rápido (toma/sueño/pañal/medida/hito, con la hora
  actual precargada) más la línea temporal, la predicción de sueño, y
  las listas de crecimiento e hitos. `loadBabyData()` (línea temporal +
  crecimiento + hitos + predicción) se llama tanto en `onMounted` como
  justo después de crear/unirse a un bebé, mostrando `loading` en los
  dos casos — antes solo se llamaba al montar el componente, así que
  unirse a un bebé con historial real (justo el caso de uso de unirse,
  a diferencia de crear uno) se quedaba sin cargarlo hasta recargar la
  página a mano. Sondea `/timeline` cada 15 segundos (pausado con la app en segundo plano)
  mientras la vista está montada — mismo patrón que el import de BGG en
  LudoDex, sin websockets ni infraestructura nueva — para que lo que
  registre un cuidador aparezca en la pantalla del otro sin recargar
  (crecimiento/hitos/predicción no están en ese sondeo todavía: cambian
  con mucha menos frecuencia que tomas/sueño/pañales) — la predicción
  sí se refresca aparte, como una llamada de fondo que no bloquea el
  guardado, cada vez que se crea/edita/borra una toma o un sueño
  (`onSubmitFeed`/`onSubmitSleep`/`onDeleteEntry`): antes solo se
  cargaba una vez al entrar en el dashboard, así que se quedaba con
  los datos iniciales hasta recargar la página a mano aunque el
  registro nuevo sí apareciera al momento en la línea temporal. Los
  cinco campos
  de fecha (toma/sueño/pañal/medida/hito) llevan `:min` calculado a
  partir de `babies.current?.birth_date` (`minDate`/`minDateTime`,
  `undefined` si el bebé todavía no tiene fecha de nacimiento): nada de
  eso tiene sentido antes de que el bebé haya nacido, y el propio
  navegador bloquea el envío con su aviso nativo si se intenta. La API
  aplica la misma regla por su cuenta (ver `api/README.md`), no solo el
  frontend. Tocar una fila de la línea temporal (o de la lista de
  crecimiento) abre el mismo formulario de registro rápido precargado
  (`openFeedEdit()`/`openSleepEdit()`/`openDiaperEdit()`/
  `openGrowthEdit()`, un `editing*Id` por tipo — mismo patrón que ya
  tenía el hito), no solo verla/borrarla; `EntryCard.vue` envuelve su
  contenido en un botón propio para que el icono de borrar (fuera de
  ese botón, no dentro) siga siendo un control independiente. Los
  campos de fecha/hora (toma/sueño/pañal, no medida/hito, que solo
  llevan fecha) pasan por `toLocalInputValue()`/`toUtcIso()` en ambas
  direcciones, sigan siendo el `<input type="datetime-local">` nativo o
  `DateTimeWheel.vue` (ver más abajo) - el modelo es el mismo string en
  ambos casos: el backend corre en `app.timezone=UTC`, pero ese formato
  no lleva zona horaria propia, así que mandar su valor tal cual hacía
  que el servidor lo tomara como si ya fuera UTC en vez de hora local -
  se descubrió al editar sin tocar la hora y ver que igualmente se
  desplazaba en cada guardado. Inicio de toma, inicio/fin de sueño y
  pañal usan `DateTimeWheel.vue` (tres `WheelColumn.vue` - día, hora,
  minuto - con sonido al deslizar, ver "Sonido y vibración al
  interactuar" más abajo). Fin de sueño fue la excepción durante un
  tiempo (se quedaba con el `datetime-local` nativo), porque puede
  dejarse vacío a propósito ("sigue durmiendo") y una rueda no
  representa "vacío" por sí sola - ahora lleva la misma rueda que el
  resto, junto a un interruptor "Sigue durmiendo"
  (`sleepStillOngoing`) que la oculta y manda `ended_at: null` cuando
  está activado (por defecto al crear); al editar, arranca encendido o
  apagado según si el sueño ya tenía `ended_at`, y si no lo tenía, la
  rueda parte igualmente de "ahora mismo" por si se apaga el
  interruptor, no de un valor vacío que no sabría representar. Una
  toma al pecho también lleva un selector de
  duración (`feedDurationOptions`, chips "Sin indicar"/5/10/15/20/30/45+ min,
  mismo estilo que el color de las heces del pañal) - se manda como
  `feedStartedAt` + los minutos elegidos convertidos a un `ended_at`
  absoluto (`feedEndedAtIso()`), no como un valor aparte, así que si se
  toca la hora de inicio sin tocar la duración, el fin se mueve con ella
  en vez de quedar fijo en el pasado. Ese instante se recorta a "ahora
  mismo" si cae en el futuro (toma recién empezada, los minutos elegidos
  aún no han pasado) - la API rechaza cualquier `ended_at` futuro, y
  obligar a esperar a que la toma termine de verdad para poder guardar
  la duración no parecía buena idea. Se manda siempre explícito (`null`
  cuando no aplica, nunca omitido del payload): omitir la clave del todo
  al editar dejaba una duración ya guardada sin tocar en la fila
  (`$feedModel->update()` solo pisa las columnas presentes en el array
  validado), así que poner "Sin indicar" en una toma con duración previa
  no la borraba. Biberón y sólido no llevan duración - `ended_at` en la
  API ahora lleva `prohibited_unless:type,pecho` (ver `api/README.md`).
  Un primer intento añadió una tarjeta "toma de pecho en curso" (encima
  de todo lo demás en el Dashboard, con su propio "Finalizar"), pero se
  retiró: a diferencia del sueño, una toma sin `ended_at` no significa
  "en curso" - es sencillamente el estado normal de no haber indicado
  duración (opcional, nadie está obligado a cronometrar cada toma), así
  que la tarjeta salía siempre que la última toma de pecho cargada no
  tuviera duración, aunque fuera de hace horas. Un sueño en curso sí
  lleva su propio "Finalizar" directamente en la tarjeta de la línea
  temporal (`onFinishSleep()`) - ahí `ended_at === null` sí es de verdad
  "está pasando ahora mismo", gracias al 💤 pulsante que ya existía para
  detectarlo. Este botón SÍ guarda directamente al pulsarlo (`ended_at`
  a "ahora mismo"), sin abrir el formulario a confirmar: un sueño solo
  lleva una fecha que fijar, no hay nada más que repasar antes de
  guardar como sí lo hay en una toma (lado, tipo de leche, duración...);
  si se pulsó por error, la propia fila ya permite editarlo después como
  cualquier otra entrada. Mientras está en curso tampoco lleva badge de
  duración (`entryDuration()` solo calcula para un sueño con `ended_at`)
  - el contador en vivo al lado del botón era ruido de más, no
  información extra; el badge aparece una vez tiene fin de verdad.

  Un primer intento metió este botón dentro del slot `#actions` de
  `EntryCard.vue` (el mismo del icono de borrar). Bug real en
  producción: con `swipe_to_delete_enabled` activado, `#actions` solo se
  revela deslizando la fila hacia la izquierda - un "Finalizar" pensado
  para verse siempre quedaba escondido detrás de ese gesto. Un segundo
  intento lo sacó de `#actions` a un slot nuevo, pero como hermano
  directo de todo el panel - sin el fondo de categoría de la tarjeta,
  colgaba como una franja aparte en vez de leer como parte de ella.

  La versión final de `EntryCard.vue` separa el panel visible en reposo
  del panel de borrar de verdad: un `<div>` con el fondo/padding de
  categoría agrupa el `<button>` clicable (icono, título, badge) junto
  al slot nuevo `#primaryAction`, ambos siempre a la vista; el panel que
  revela el swipe (`#actions`, el `DeleteButton`) vive aparte, como
  hermano de ese panel dentro del contenedor con scroll-snap - solo ese
  se esconde tras el gesto, por ser la acción destructiva. `#primaryAction`
  es hermano del `<button>` del row, no contenido dentro de él: anidar
  un botón ("Finalizar") dentro de otro (el propio row, clicable para
  abrir la entrada) es HTML inválido y el navegador lo corta solo,
  rompiendo el DOM. `revealPx` queda en su único uso original (un solo
  `DeleteButton`). El avatar en
  `AppHeader.vue` abre una hoja de "Tu cuenta" (datos personales,
  idioma, barra de accesos, contraseña, foto) - `AccountSheet.vue`,
  montada una sola vez en `App.vue` junto al propio `AppHeader`, no
  dentro de `DashboardView.vue` como al principio: `AppHeader` es
  global y no puede llamar a una función local de una vista concreta,
  así que el abrir/cerrar cruza ese límite vía `stores/ui.ts` - un
  store deliberadamente mínimo (un booleano y dos acciones). Vivir
  dentro de `DashboardView.vue` era justo el bug real encontrado en
  producción: desde cualquier otra ruta (`/contracciones`, por
  ejemplo) el click ponía la bandera a `true`, pero no había ningún
  `<BottomSheet>` escuchándola ahí, así que no pasaba nada visible. El
  wordmark "👶 PequeDex" se queda siempre a la izquierda; a la derecha,
  en cuanto hay cuenta y bebé, el toggle de tema, el avatar (sin el
  nombre al lado) y "Cerrar sesión" como icono, en ese orden. El código
  de invitación
  (`inviteCodeExpanded`) empieza siempre colapsado y no se recuerda
  entre visitas — solo hace falta una vez, al vincular al otro
  cuidador, y esa tarjeta se ve en cada visita al dashboard. Tocar el
  nombre del bebé lo despliega (`InviteCodePanel.vue`: copiar, compartir el
  enlace de invitación y generar otro código, con confirmación); el botón de sexo/fecha de nacimiento,
  al lado, es un control aparte que no colapsa ni expande nada al
  pulsarlo.
- **Contador de contracciones** (`src/views/ContractionsView.vue`,
  `src/components/ContractionTimeline.vue`, ruta `/contracciones`) — vista
  propia, no una categoría más de la barra de accesos: el cronómetro en vivo
  y la línea temporal con intervalos no encajan en el patrón de
  hoja-inferior del resto de categorías, y solo tiene sentido antes de nacer
  el bebé. Se enlaza desde una tarjeta en el dashboard visible solo mientras
  `babies.current.birth_date` está vacío — desaparece sola en cuanto se
  rellena, sin quedar como enlace muerto. `lib/contractionStats.ts` es una
  función pura (ventana de los últimos 60 minutos) para "veces por hora /
  duración media / intervalo medio", testeable sin montar Pinia.
  `ContractionsView.vue` mantiene un único `now` (un `setInterval` de 1s)
  que pasa como prop a `ContractionTimeline.vue`, para que el contador en
  vivo de la fila activa y las estadísticas del encabezado no se
  desincronicen por llevar cada uno su propio intervalo. Ese mismo `now`
  alimenta `sinceLastLabel` ("Desde la última: mm:ss", justo encima de la
  fila más reciente de la línea temporal — vivió primero sobre el botón de
  inicio, en la barra flotante, pero quedaba lejos de la contracción a la
  que se refiere): mientras no hay ninguna contracción en marcha pero ya
  existe una anterior, cuenta en vivo el tiempo transcurrido desde su
  `ended_at` - desaparece en cuanto se inicia una nueva y vuelve a empezar
  desde cero al detenerla, sin dato nuevo que guardar (es el mismo cálculo
  que ya hacía `ContractionTimeline.vue` para el chip de intervalo, solo que
  en vivo en vez de a posteriori). Ese mismo chip de intervalo pasa el
  umbral de "demasiado largo" de 50 a 60 minutos (`LONG_GAP_MINUTES`,
  también en el PDF exportado). La hoja de edición usa
  `toLocalInputValueWithSeconds()` (hermana de `toLocalInputValue()`, que se
  queda igual para el resto de formularios del dashboard) junto con
  `step="1"` en sus dos campos, para poder ajustar los segundos de
  inicio/fin, no solo el minuto - sin esto los segundos reales se perdían
  nada más abrir la hoja. Intensidad en 3 niveles — Leve/ Moderada/Intensa —
  en vez de los 4 del original de referencia (pedido explícito). El registro
  de rotura de bolsa de aguas (`babies.current.water_broke_at`, vía
  `updateBaby()`, sin acción de store nueva) mejora el original en dos
  puntos pedidos: se ve la fecha completa además de la hora, y es editable,
  no solo "restablecer". `lib/datetimeInput.ts` (extraído de
  `DashboardView.vue`, que antes lo definía inline) centraliza
  `toLocalInputValue`/`nowForInput`/ `toUtcIso`, reutilizado ahora por ambas
  vistas. La hora local se lee campo a campo (`getHours()`...), nunca
  sumando el desfase horario y leyendo en UTC: esa suma se hacía en hora
  local y la noche del cambio de hora de octubre, entre la 1:00 y las 3:00,
  abría cada registro con una hora de más.
  `lib/__tests__/datetimeInput.spec.ts` fija los dos cambios de hora con
  `TZ=Europe/Madrid`. La exportación a PDF
  (`babies.exportContractionsPdf()`) pide el endpoint con `responseType:
  'blob'` en vez de un `<a href>` directo — la API usa token Bearer, no
  cookies, así que un enlace normal no llevaría la cabecera de autorización
  — y dispara la descarga con un `<a download>` temporal sobre un
  `URL.createObjectURL(blob)`. Bug real encontrado al probar en vivo:
  `ContractionController@store` no pasaba `ended_at` a `create()`, así que
  Eloquent omitía la clave del JSON de respuesta en vez de mandar `null` —
  como el frontend detecta la contracción en marcha comparando `ended_at ===
  null`, el botón de inicio/detener se quedaba atascado y
  `contractionStats.ts` contaba la fila activa como "completada", dando
  `NaN:NaN` en la duración media (ver la nota del mismo problema con
  `intensity` en `api/README.md`). `ContractionTimeline.vue` fue rediseñado
  tras una segunda pasada para acercarse más a la app de referencia: filas
  en píldora con la hora y el número de contracción grandes junto al círculo
  (conectados por una línea gruesa), duración/intensidad/menú más discretos
  dentro de la píldora, separador de día entre grupos, y chip de intervalo
  alineado a la derecha en vez de centrado. Los botones de "Inicio de
  contracción"/"Detener" y de rotura de bolsa dejaron de estar en el flujo
  normal de la página y pasaron a un pie fijo teletransportado a `<body>`
  (mismo patrón que `BottomSheet.vue`, para no depender de que ningún
  ancestro tenga `transform`), flotando sobre el historial en la parte
  inferior de la pantalla. `sinceLastLabel` pasó luego por dos ajustes:
  primero a la misma píldora con borde alineada a la derecha que usan los
  chips de intervalo (antes texto centrado aparte), congelando su texto en
  "> 60 min" al superar `LONG_GAP_MINUTES` sin dejar de contar por debajo;
  después de `ContractionsView.vue` a `ContractionTimeline.vue` como prop,
  porque vivir antes del propio componente la dejaba pegada al separador de
  día en vez de a la fila de la contracción cuando esta era de un día
  distinto al de "ahora". El icono de la tarjeta de enlace del dashboard
  cambió de una gota (ya usada dentro de esta misma vista para la rotura de
  bolsa de aguas, así que sugería "agua") a un cronómetro. Botón "Eliminar
  todas las contracciones" (mismo patrón de confirmación en dos pasos que
  "Dejar de cuidar al bebé") que llama a `babies.deleteAllContractions()` —
  útil tras una falsa alarma, sin tener que borrar fila por fila. Vivió
  primero en los ajustes del bebé (`DashboardView.vue`, junto a "Dejar de
  cuidar"), siempre visible aunque no hubiera ninguna contracción que
  borrar; se movió al final de la propia `ContractionsView.vue` — la página
  que de hecho sabe si hay contracciones cargadas — y ahora solo aparece
  cuando las hay. El PDF exportado se ordenó de más reciente a más antigua
  (igual que en pantalla — antes salía al revés) y recibió una pasada de
  legibilidad para papel: tipografía más grande, separador de día centrado,
  columnas reequilibradas (duración más estrecha, el resto más ancho) y
  contenido alineado a la derecha. Ganó también cabecera con estadísticas y
  fecha de generación, pie de página con el logo de la app, y la rotura de
  bolsa de aguas integrada como una fila más en su hueco cronológico dentro
  de la propia línea temporal, en azul para distinguirse como evento aparte
  (ver `api/README.md` para el detalle del lado backend).
- **Sexo al crear el bebé, eliminar bebé para el cuidador único**
  (`DashboardView.vue`) — el formulario de onboarding ("Empieza con tu
  bebé") solo pedía nombre y fecha prevista de parto; el sexo (opcional,
  ya aceptado por el backend desde antes) quedaba relegado a fijarse
  después desde "Sexo / fecha de nacimiento". Ahora el mismo
  `SegmentedControl` de esos ajustes aparece también al crear el primer
  bebé y al añadir uno adicional. Por otro lado, "Dejar de cuidar al
  bebé" ya rechazaba salir como único cuidador (dejaría el bebé sin
  nadie vinculado — ver `api/README.md`), pero no ofrecía alternativa:
  la única salida real era compartir antes el código de invitación con
  alguien más. Cuando el servidor lo rechaza por eso (422, no por falta de
  conexión), la propia hoja de ajustes muestra ahora "Eliminar este bebé" justo debajo del error —
  `babies.remove()` → `DELETE /babies/{baby}`, mismo patrón de
  "detectar el 422 concreto y ofrecer la salida real" que ya usa
  `leaveError`.
- **Tipo de leche en tomas de pecho, color de las heces en pañales
  sucios** (`DashboardView.vue`) — al elegir "Pecho" en el formulario de
  "+ Toma" aparece un segundo `SegmentedControl` ("Calostro"/"Leche",
  con "Leche" preseleccionada por defecto, mismo sitio que ya ocupaba el
  selector de lado). El formulario de "+ Pañal" gana un selector de
  color (Verde/Amarillo/Marrón/Meconio) que solo se muestra con
  "Sucio"/"Ambos" — un pañal solo mojado no tiene heces que describir, y
  el backend lo rechaza si se manda ahí (ver `api/README.md`). No es un
  `SegmentedControl` de texto como el resto de selectores de la app:
  cada opción es un círculo con el color real (tonos apagados, no CSS
  named colors — el meconio, deliberadamente casi negro en vez de un
  "negro" plano, es el motivo real del cambio: un cuidador reconoce un
  pañal por su color, no leyendo la palabra "Marrón"), con una marca de
  verificación blanca sobre la opción elegida (`ring-2 ring-brand
  ring-offset-2`, mismo patrón ya usado en `WeeklySleep.vue` para
  marcar "hoy"). "Sin indicar" es la excepción y sigue siendo un botón
  de texto — no representa ningún color, forzarlo a un círculo gris no
  comunicaría nada. Ambos campos (tipo de leche y color) viajan como
  `undefined`/`null` fuera de su contexto (toma no-pecho, pañal mojado)
  para no depender de que el backend ignore un valor que no debería
  haberse mandado.

- **Formularios** — `NotesField.vue` añade una nota plegada a tomas, sueños,
  pañales, temperaturas y medidas. `lib/feedDefaults.ts` decide con qué se
  abre "+ Toma": el lado contrario al de la última de pecho, la cantidad del
  último biberón, y biberón de entrada si lo fueron las tres últimas.
- **Enlace de invitación** (`lib/inviteLink.ts`) — `…/#invitacion=CÓDIGO`, en
  el fragmento para que el código no llegue a ningún servidor (los antiguos
  `?invite_code=` siguen valiendo). Sin sesión lleva al registro con el código
  puesto; con ella, a la hoja de unirse al bebé.
- **Alta del bebé** (`BabyOnboardingWizard.vue`) — pregunta si ya ha nacido y
  pide la fecha que corresponda. "Saltar" no guarda ninguna: antes dejaba la
  de hoy como fecha prevista.
- **Ajustes de "Tu cuenta"** (`AccountSheet.vue`) — se guardan al tocarlos;
  `savedSetting()` es el patrón común: cambia en el acto y vuelve atrás si el
  servidor lo rechaza y no se ha tocado otra vez. Uno nuevo es una entrada
  más en `switches`.

## Idioma

`src/i18n.ts` configura `vue-i18n` con español e inglés — ver la nota de
arquitectura en el README raíz sobre por qué solo estos dos, a
diferencia de los 5 idiomas de LudoDex/MIRA. Sin selector rápido en la
cabecera (se quitó para ganar espacio en el nav, y porque quien usa la
app a diario no va a cambiar de idioma mientras la usa): cambiarlo es
ahora un control segmentado más dentro de "Tu cuenta"
(`AccountSheet.vue`, junto a nombre/email), que llama a `setLocale()`
y persiste la elección en `localStorage` bajo la clave `pequedex_locale`.
Solo el español va en el fichero principal: el inglés se descarga cuando
hace falta (`loadLocale()`), y `main.ts` espera a tenerlo para montar la
app; si falla, arranca en español.
Login/registro no tienen cuenta todavía donde guardar esa preferencia,
así que `getStoredLocale()` cae al idioma del navegador
(`navigator.language`) en vez de forzar español — mismo patrón que
MIRA MarketLens — y solo usa lo guardado si el usuario ya lo cambió
alguna vez desde "Tu cuenta". Los mensajes viven en
`src/locales/{es,en}.ts`; los valores de los enums del backend
(`izquierdo`/`derecho`/`ambos`, `mojado`/`sucio`/`ambos`) se traducen en
el punto de uso — son valores internos en español, no texto de interfaz.
El español es la fuente de verdad al tocar copy: un cambio de texto se
hace primero ahí y el inglés se ajusta para seguirlo, no al revés.
Comprobación estructural rápida de que ambos ficheros tienen las mismas
claves (útil tras un cambio grande, no algo que haga falta correr
siempre) — un script de Node de una vez, sin dependencia nueva:
convierte cada `export default` a `module.exports` al vuelo, hace
`require()` del resultado y compara las claves aplanadas de los dos
objetos.

## Barra de accesos personalizable

Cada cuidador elige qué categorías (toma/sueño/pañal/crecimiento/hito)
quiere ver en la barra de accesos rápidos del dashboard, desde "Tu
cuenta" (`DashboardView.vue`, junto al selector de idioma) — a
diferencia del idioma, esto sí vive en el backend
(`auth.updateActionBarCategories()` → `PUT /user/action-bar`, ver
`api/README.md`), porque afecta a qué bloques se ven y no solo al
texto de la interfaz. Cada categoría es un botón-toggle (el propio
icono, no un checkbox aparte): relleno sólido con el color de la
categoría y una marca de verificación cuando está activa, contorno
gris cuando no. El guardado es al vuelo, igual que el idioma — sin
deshabilitar el resto de iconos mientras la petición está en curso
(eso hacía parpadear los 5 en cada pulsación en una versión anterior),
solo revierte si la petición llega a fallar de verdad.

Con un mínimo de 3 categorías (`MIN_ACTION_BAR_CATEGORIES` en
`lib/category.ts`, igual que el `min:3` del backend): al llegar al
mínimo, el icono de cada categoría todavía activa se deshabilita en
vez de dejar que el usuario llegue al error de validación del
servidor. `ActionBar.vue` no solo quita el icono de la categoría
desactivada — con menos elementos, el resto crece de forma notable
(32px con las 5, 44px con 4, 56px con 3) en vez de dejar hueco vacío
en la barra, con el texto y el padding del contenedor escalando junto
al icono. Las secciones del dashboard ligadas a una categoría
desactivada (predicción y semana de sueño, lista de crecimiento,
hitos) también dejan de renderizarse, igual que su acceso rápido.

"Hito" es la única de las 5 categorías que además tiene su propio
interruptor maestro (`milestones_enabled`, ver más abajo) - cuando
está apagado, `enabledCategories` en `DashboardView.vue` lo filtra por
encima de lo que diga esta selección, y el propio icono desaparece de
este selector (`AccountSheet.vue`) para no ofrecer una opción que no
tendría ningún efecto visible.

## Atajos del icono de la app instalada

Con la app instalada, mantener pulsado el icono ofrece **+ Toma**, **+ Sueño** y
**+ Pañal** (`shortcuts` en `public/manifest.webmanifest`). Cada uno abre
`/PequeDex/?atajo=toma|sueno|panal` y el Dashboard abre el mismo formulario de
registro rápido que los botones de la barra (`readShortcutFromUrl` /
`openPendingShortcut` en `DashboardView.vue`).

- Cada atajo lleva su icono: el mismo dibujo que la app usa para esa categoría
  (`CategoryIcon.vue`) en blanco sobre su color. Los PNG de
  `public/icons/shortcut-*.png` se generan con
  `node scripts/generate-shortcut-icons.mjs` (hay que repetirlo si cambian los
  dibujos o los colores de `base.css`); `lib/__tests__/manifest.spec.ts`
  comprueba que son distintos y existen.
- Se abre en cuanto hay un bebé, incluido el de la foto guardada
  (`lib/snapshot.ts`): sin conexión y sin esperar a la red, que es cuando más se
  usa (de noche).
- El parámetro `?atajo=` se quita de la URL al leerlo, para que recargar o
  compartir la dirección no vuelva a abrir el formulario.
- Un valor desconocido se ignora sin más.
- Plataformas: Android (Chrome) los muestra al mantener pulsado el icono; iOS
  (Safari) no admite `shortcuts` del manifiesto, así que allí no aparecen.
- Cubierto por cuatro pruebas e2e (`e2e/smoke.spec.ts`): cada atajo abre su
  formulario y deja la URL limpia, y un valor desconocido se ignora.

## Predicciones

Las tarjetas de próxima toma/próximo sueño (`feedPredictionLabel`/
`sleepPredictionLabel` en `DashboardView.vue`) vivían en un recuadro
destacado con su propio icono grande, al final del dashboard, después
de la línea temporal. Se movieron justo debajo de las estadísticas de
hoy — es la pregunta que de verdad se mira primero al abrir la app —
y pasaron a usar `EntryCard`, el mismo componente que cada fila de la
línea temporal, para que se lean como un evento más en vez de un
bloque visual aparte. Solo se muestran en "hoy" (`isRhythmToday`, ver
la nota de "Línea temporal" más arriba); en un día pasado no tiene
sentido estimar algo relativo a "ahora". `EntryCard` trae de fábrica
elevación al hover, icono que escala y un `<button>` con `@click` -
pero no hay nada real detrás de una predicción que abrir, así que
invitaban a un toque que no hacía nada. Nuevo prop `interactive`
(`false` para estas dos, `true` por defecto en el resto): en `false`
el contenido se envuelve en un `<div>` en vez de un `<button>`, sin
`card-interactive` ni el grupo que dispara el hover del icono - mismo
layout exacto, sin la promesa visual de que algo va a pasar al
tocarlo.

Nuevo interruptor "Predicciones" en "Tu cuenta" (`AccountSheet.vue`,
junto a la barra de accesos, mismo patrón de guardado al vuelo con
reversión si el `PUT` falla) que activa/desactiva
`auth.user.predictions_enabled` (`auth.updatePredictionsEnabled()` →
`PUT /user/predictions`, ver `api/README.md`) — por si alguien
prefiere no ver estimaciones, solo lo registrado. Activadas por
defecto.

Mismo patrón exacto para el interruptor "Tarjetas resumen del día"
(`auth.user.today_summary_enabled`, `PUT /user/today-summary`) que
muestra/oculta `TodaySummary.vue` (tomas/sueño/pañales bajo la tarjeta
del bebé) — activado por defecto, `v-if` directo en la propia etiqueta
`<TodaySummary>` en `DashboardView.vue`, sin tocar el componente.

## Sonidos para dormir

Nueva sección (`SoundsView.vue`, ruta `/sonidos`): elegir un sonido de
una rejilla de 6 categorías (ruido blanco, tormenta, latido, grillos,
olas, ventilador) y reproducirlo con un temporizador (15/30/45/60 min o
sin límite), con un fundido de entrada fijo (1.5s, independiente de la
duración elegida) al arrancar y un fundido de salida que sí escala con
ella, en el último 10% del tiempo, en vez de un corte en seco en
ninguno de los dos extremos. Cambiar la duración mientras ya suena el
fundido de salida (con el selector de duración) deshace ese fundido en
vez de dejarlo silenciado para siempre con la cuenta atrás ya
reiniciada — para el ruido blanco cancela la automatización de
`GainNode` ya agendada (una rampa de Web Audio programada en un
instante *absoluto* que no se cancela sola), para los ficheros
`<audio>` restaura `volume = 1`; encontrado en una revisión de
fiabilidad tras varias iteraciones seguidas sobre `useSoundPlayer.ts`.
Validado primero con un borrador interactivo
(artifact HTML con los tokens reales de la app) antes de tocar código
real. La entrada al Dashboard (`SoundsLinkCard.vue`) va junto a la de
Contracciones, salvo cuando "Tarjetas resumen del día" (ver más abajo)
está activo y el bebé ya ha nacido: ahí baja justo debajo de
`TodaySummary`, para no interponerse entre la tarjeta del bebé y las
tomas/sueño/pañales de hoy.

Cada categoría tiene su propio color de icono (`soundText`/`soundBg`
en `lib/soundCategory.ts`, tokens `--sound-*` en `base.css` con
variante clara/oscura — mismo patrón que `categoryText`/`categoryBg`
de `lib/category.ts` para tomas/sueño/pañales) en vez de compartir el
`bg-brand-teal` genérico, para distinguirlas de un vistazo en la
rejilla de 6. La animación de "reproduciendo" (un anillo respirando,
`.timer-ring`, en `currentColor` para heredar el color de cada
categoría) vive directamente en el badge del icono de la tarjeta que
está sonando en la rejilla, no en un círculo aparte duplicado en el
panel inferior — ese panel solo lleva el selector de duración, el
texto de estado ("Reproducir Grillos", "Quedan 04:12"…, con el nombre
de la categoría integrado en el propio texto) y el botón de play/stop.

**"Ruido blanco" no usa ningún fichero de audio** — se genera en el
momento con la Web Audio API (`AudioContext` + un buffer de ruido
relleno con `Math.random()` + un `GainNode` para el fundido y los
fundidos de entrada/salida), así que esa categoría concreta nunca va a
depender de un asset con licencia. Al generarse a escala digital
completa (RMS de ~-4.8dBFS) sonaba notablemente más fuerte que los
ficheros mp3 reales (que rondan -22.5dB de media) incluso al mínimo de
volumen del dispositivo — el propio `GainNode` lleva una ganancia fija
de 0.13, calculada para igualar su RMS al de las otras categorías, en
vez de sonar a escala completa.
Las otras 5 sí reproducen un `<audio loop>` apuntando a
`public/sounds/<categoría>.mp3`. **Las 6 categorías tienen ya audio
real** (bucles de **5 min a 128 kbps**, 4,6 MB cada uno, 23 MB en total;
salen de un tramo de las grabaciones originales de ~20min-1h que pasó
Odei. Antes eran de 15 min y ~14 MB cada uno (68 MB), lo que en datos
móviles podía costar hasta 14 MB por reproducción y subía 70 MB en cada
despliegue. El `<audio loop>` del navegador repite el fichero las veces
que haga falta para cubrir la duración elegida en el temporizador).
**Por qué 5 min a 128 kbps y no menos kbps:** a 64 kbps (estéreo o mono)
el ruido de lluvia/olas/ventilador suena "acuoso" — el ruido es lo más
difícil de comprimir —, así que se acortó el bucle en vez de bajar la
calidad. Cada bucle lleva un *crossfade* de 3 s de potencia constante
entre su final y su propio principio (filtros `afade` en curva `qsin` +
`amix` de `ffmpeg`: el final del clip se funde con su comienzo, de modo
que al dar la vuelta el sonido es continuo, no un recorte a tijeretazo);
el tipo de sonido continuo (agua, lluvia, latido, ventilador) lo permite
sin que se note. Se generaron con el `ffmpeg` de JDownloader, a partir de
un tramo desde el segundo 120 de cada original (`-ss 120 -t 303`).
Los audios **no** los toca el service worker (se piden por rangos y no se
cachean): cada reproducción en frío los baja de la red. Si en el futuro algún
fichero llegase a faltar, el propio evento `error` del `<audio>`
marca esa categoría como "Audio pendiente" en su tarjeta
(deshabilitando solo el botón de reproducir, no toda la tarjeta) en
vez de dejarla "reproduciendo" para siempre sin sonido real.

El estado (categoría activa, cuenta atrás, si está sonando, qué
categorías están marcadas como no disponibles) vive en
`useSoundPlayer.ts` (`src/composables/`, primer fichero de esa carpeta
en este repo) como un **singleton a nivel de módulo** — los refs se
declaran fuera de la función exportada, así que todo importador
comparte la misma instancia — mismo criterio que `useTheme.ts` de
LudoDex. Es deliberado: el sonido tiene que seguir sonando si el
usuario navega fuera de `/sonidos` (todo el sentido de la función es
"sonar mientras el bebé se duerme", no "solo mientras esta pantalla
está abierta"), así que no puede vivir en el estado local de la vista.
`SoundsView.vue` solo guarda localmente qué tarjeta está *seleccionada*
(qué se ve en el reproductor); tocar una categoría distinta llama a
`stop()` si algo estaba sonando, para que cambiar de sonido sea un
corte limpio. Un doble click/doble toque rápido sobre la misma tarjeta
(detectado a mano por diferencia de tiempo entre clicks, 400ms, no con
el `dblclick` nativo — más fiable en móvil que desactiva el zoom por
doble toque) reproduce esa categoría directamente, o la para si ya
estaba sonando, sin pasar por el botón de play del panel inferior.

Última categoría/duración elegida persistida en `localStorage`
(`pequedex_sound_last`, mismo patrón de getter/setter con guardas que
`theme.ts`), para preseleccionarlas la próxima vez sin arrancar el
audio automáticamente. Wireado también un `navigator.mediaSession`
básico (metadata + controles de play/pause en la pantalla de bloqueo)
como mejor esfuerzo, envuelto en `try/catch` — un PWA puede seguir
siendo suspendido en segundo plano por el sistema operativo pese a
esto, no es una garantía, y la propia API puede no existir en todos los
entornos. El título de esa metadata se traduce con `i18n.global.t`
(no el `t()` de un componente, porque `useSoundPlayer.ts` no lo es) a
partir del `labelKey` de `SOUND_CATEGORIES` y se capitaliza la primera
letra — usar el id interno tal cual (`category.value`, ej. `"waves"`)
dejaba la notificación en inglés y sin traducir en Android aunque el
resto de la app estuviera en español.

Tests en `useSoundPlayer.spec.ts` con `AudioContext`/`HTMLMediaElement`
mockeados a mano (ninguno de los dos existe en jsdom) y
`vi.useFakeTimers()` para la cuenta atrás: parada automática en 0,
fundido real en las dos rutas de audio (ramp de ganancia para ruido
blanco, `volume` decreciente para `<audio>`), cambio de categoría a
media reproducción detiene la anterior antes de arrancar la siguiente,
un fallo de reproducción marca "no disponible" sin dejar `playing=true`,
"sin límite" nunca dispara fundido ni parada automática, y la
persistencia sobrevive a un reimport fresco del módulo
(`vi.resetModules()`). Deliberadamente sin un `SoundsView.spec.ts` —
sería el primer test de vista del repo (solo hay tests de componentes y
stores hasta ahora), sin patrón previo de montaje con router + i18n +
un composable-singleton, y su cobertura real más allá del composable ya
testeado y de `SegmentedControl`/el icono (triviales) sería solo de
marcado/cableado.

## Sonido y vibración al interactuar

Interruptor "Sonido y vibración al interactuar" en "Tu cuenta"
(`auth.user.interaction_feedback_enabled`,
`PUT /user/interaction-feedback`, activado por defecto). Composable
nuevo `useFeedback.ts` (`src/composables/`) — sin estado de singleton,
solo funciones (`tap`/`success`/`error`/`cancel`/`select`/`nav`/
`navBack`/`theme`/`tick`/`warnVibrate`) que comprueban ese ajuste en
cada llamada, no en un valor cacheado, para que activarlo/desactivarlo
tenga efecto inmediato sin recargar la página:

- **Sonido**: tonos cortos sintetizados con Web Audio sobre un único
  `AudioContext` reutilizado entre llamadas — sin ningún fichero de
  audio, mismo criterio que el ruido blanco de Sonidos para dormir.
  Cada tipo tiene su propio timbre, no un genérico reutilizado: `tap`
  un blip discreto, `success` dos notas ascendentes, `error` un tono
  grave con doble pulso, `cancel` un barrido descendente (`playSweep`,
  frecuencia deslizante en vez de fija — un "paso atrás"), `select`
  dos blips muy cortos y agudos (el tic-tic de un selector), `nav` un
  arpegio de 3 notas ascendentes (494/587/740Hz — un primer intento
  con `playSweep`, de barrido continuo, sonaba más a silbido que a
  confirmación), `navBack` las mismas 3 notas tocadas al revés y algo
  más juntas (un repliegue rápido, no una entrada espejada a cámara
  lenta), `theme` dos notas superpuestas algo más largas, `tick` un
  único blip muy corto (35ms) y discreto pensado para repetirse varias
  veces seguidas sin solaparse ni sonar a ruido continuo — el clic de
  un dial físico, no una confirmación puntual; `download` un barrido
  ASCENDENTE corto y limpio (480→820Hz) — tercer intento: una primera
  versión con `playSweep` descendente + golpe grave sonaba apagada, una
  segunda con dos notas discretas bajando (740→523Hz) tampoco convencía
  —, más parecido al "whoosh" de enviar un mensaje que a una
  confirmación, `downloadDone` tres notas ascendentes más brillantes
  que `success` (660/880/1175Hz, más agudas y con más ganancia en la
  última), para que "ya está, descargado" se note como su propio
  momento y no como un guardado genérico más — los dos usados por los
  botones de exportar PDF de "Estadísticas" y "Contracciones" (ver esas
  secciones). `warnVibrate` no suena — solo vibra.
- **Vibración**: `navigator.vibrate()` con feature-detect y
  `try/catch`, un patrón distinto por tipo (`8`ms `tap`, `10`ms
  `success`, `[12, 40, 12]` `error` — estos dos últimos son los que ya
  usaba `toast.ts` en un `hapticBuzz()` local antes de este cambio,
  ahora centralizados aquí — `6`ms `cancel`/`warnVibrate`,
  `[5, 18, 5]` `select`, `14`ms `nav`, `10`ms `navBack`, `16`ms
  `theme`, `3`ms `tick`, `[10, 30]` `download`, `[8, 15, 8]`
  `downloadDone`). **No existe en PC ni en iOS Safari** — Apple nunca
  ha implementado la Vibration API ahí y no tiene planes anunciados de
  hacerlo; en esas plataformas el ajuste solo controla el sonido.

En vez de instrumentar cada botón de la app uno a uno, se engancha en
los puntos de interacción que ya existían en el código:

- **`directives/press.ts`** (`v-press`, ya aplicada a ~20 botones
  primarios/submit de Dashboard/Contracciones/AccountSheet/auth/
  onboarding para el efecto visual "pulsado"): `feedback.tap()` en el
  mismo `pointerdown` que añade la clase `.is-pressed` — cubre todos
  esos botones sin tocarlos uno por uno, incluido el start/stop de
  Contracciones.
- **`ActionBar.vue`**: `tap()` en `onTap()`, junto al ripple que ya
  dibuja al cambiar de categoría.
- **`EntryCard.vue`**: `tap()` al tocar una entrada interactiva para
  abrir su editor (`openEntry()`, usado tanto en modo normal como en
  modo swipe) - el mismo sonido que abrir esa hoja desde "+ Toma"/etc.
  en la barra de accesos. No suena cuando el toque solo cierra el
  panel de borrar ya revelado en modo swipe (eso no es "abrir").
- **`DeleteButton.vue`**: `tap()` en `onClick()`, junto al shake de
  confirmación.
- **`SoundsView.vue`**: `tap()` al pulsar play/stop y en la rama de
  doble-tap que arranca/para un sonido.
- **`DailyRhythm.vue`**: `tap()` en `onPrev()`/`onNext()`, las flechas de
  navegación por día del "Ritmo".
- **`stores/toast.ts`**: su `hapticBuzz()` local se sustituye por
  `useFeedback().success()`/`.error()` según el tipo de toast — mismo
  momento (dentro de `show()`), ahora sí gateado por el ajuste en vez
  de vibrar siempre incondicionalmente.
- **`SegmentedControl.vue`**: `select()` al cambiar de valor (no al
  re-tocar la opción ya activa) — un único fichero cubre idioma,
  duración de Sonidos, tipo de toma, sexo del bebé y cualquier otro
  selector de ese tipo.
- **Selectores de tipo/color que no usan `SegmentedControl.vue`**
  (`DashboardView.vue` — llevan icono o swatch de color propio por
  opción, no solo texto, que ese componente no admite): tipo de leche
  (`onSelectFeedMilkType()`), tipo de pañal (`onSelectDiaperType()`) y
  color de las heces (`onSelectDiaperResidueColor()`) disparan `select()`
  con el mismo criterio — nada al re-tocar la opción ya activa.
  `selectMilestoneCategory()` suena siempre, sin esa comprobación — ahí
  tocar la ya activa sí es un cambio real (la deselecciona).
- **`ThemeToggle.vue`**: `theme()` en `toggle()`.
- **`WheelColumn.vue`** (selector tipo rueda, día/mes/año en el
  asistente de "Añadir bebé"; día/hora/minuto en `DateTimeWheel.vue`,
  ver más abajo): `tick()` en `onScroll()` cada vez que la fila más
  cercana al centro cambia mientras el usuario aún sigue deslizando —
  independiente del `update:modelValue` que emite por separado, solo al
  asentarse el scroll. La misma fila (`liveIndex`, actualizada en tiempo
  real, no solo al asentarse) lleva además su propio indicador visual —
  texto en negrita y color de marca, no solo la banda de fondo fija —
  para que una rueda de solo dígitos (hora/minuto) deje tan claro qué
  valor está elegido como ya dejaba una de etiquetas con texto propio
  ("Hoy"/"Ayer").
- **Botones "Cancelar"**: `cancel()` — `cancelSheet()` nuevo en
  `DashboardView.vue` (envoltura de `closeSheet()` solo para el click
  del botón, ya que `closeSheet()` en sí también se llama tras un
  guardado con éxito), y la rama "no confirmado" de los diálogos de
  confirmación en `ContractionsView.vue`.
- **Entradas/salidas de una sección propia**: `nav()` en los enlaces a
  Contracciones (`DashboardView.vue`) y Sonidos para dormir
  (`SoundsLinkCard.vue`); `navBack()` en el botón de volver de esas
  dos mismas vistas (`ContractionsView.vue`/`SoundsView.vue`).
- **`onSwitchBaby()`** (`DashboardView.vue`, pastillas de bebé del
  Dashboard): `select()` al cambiar de bebé - el propio guard contra
  re-tocar el ya activo (`if (id === babies.current?.id) return`) ya
  descarta el caso de "sin cambio real", así que suena siempre que
  llega a ejecutarse, sin repetir esa comprobación.
- **`toggleActionBarCategory()`** (`AccountSheet.vue`, accesos de la
  barra principal) y **`ToggleSwitch.vue`** (todos los interruptores):
  `tap()`.
- **`AppHeader.vue`**: `onOpenAccountSheet()` (`tap()` + abrir la hoja
  de "Tu cuenta") en el botón del avatar - no importaba `useFeedback`
  hasta ahora, era el único botón del header sin ningún sonido propio
  (`ThemeToggle.vue` ya suena solo).
- **`EntryCard.vue`**: `warnVibrate()` como preaviso a mitad del gesto
  de swipe-to-delete — el swipe aquí es scroll nativo con
  `scroll-snap` (no un drag a mano), así que el enganche es un
  listener de `scroll` que dispara un único pulso cuando el
  `scrollLeft` cruza el 50% del ancho revelado, rearmado en cuanto el
  panel vuelve a cerrarse.

Tests en `useFeedback.spec.ts` (gating on/off, ausencia de
`navigator.vibrate`/`AudioContext` sin lanzar excepción, reuso del
mismo `AudioContext` entre llamadas) y 3 añadidos a `toast.spec.ts`
para el nuevo gating.

## Diseño

Tailwind CSS v4 (`@tailwindcss/vite`, configuración CSS-first vía
`@theme` en `src/assets/base.css`) con una identidad propia pensada para
el uso real de la app — registrar algo con una mano a las 3am —, no para
verse bien en una captura:

- **Tokens en `src/assets/base.css`**: paleta cálida (marca en rosa
  empolvado + verde azulado, nada de crema+terracota genérico) con un
  color semántico por categoría de registro (toma/sueño/pañal/
  crecimiento/hito) — no decorativo: permite escanear la línea temporal
  por color e icono sin leer cada línea. Los tokens son variables CSS
  planas (`--brand`, `--feed`, etc.), no valores directos de `@theme`,
  precisamente para poder repintarlas en tiempo de ejecución con el
  cambio de tema (ver más abajo) — `@theme` solo las referencia
  (`--color-brand: var(--brand)`), porque sus propios valores quedan
  fijados en el CSS generado en tiempo de compilación.
- **Fondos con texto blanco encima: tonos "fuertes"** (`--feed-strong`,
  `--warning-strong`..., clases `bg-*-strong`, `categoryStrongBg` en
  `lib/category.ts`): las tarjetas del resumen, el botón "Dar" de la
  vitamina D y los días marcados. Con los colores de categoría el blanco
  quedaba por debajo del mínimo de contraste 4,5:1 (Tomas 2,9:1; en tema
  oscuro, más claros, 2,1–2,4:1); estos dan al menos 4,8:1 y son iguales en
  los dos temas. Gráficas, iconos y bordes siguen con los colores normales.
  Texto sobre `--danger`: `text-surface`, como `.btn-danger`.
- **Texto con el color de marca: `text-brand-text`, no `text-brand`.**
  `--brand-text` es, en los temas claros, un tono entre un 17 y un 22 % más
  oscuro que el `--brand` de cada tema (neutro, niña, niño y combo). Así llega
  a 4,5:1 sobre blanco, el fondo crema y los chips `bg-brand/10`, que con
  `--brand` se quedaban en 3,1–3,5. En los temas oscuros es igual que
  `--brand`. Bordes, rellenos y botones siguen con `--brand`.
  `--text-muted` claro es `#6a6058`. Lo vigila `e2e/accessibility.spec.ts`
  (axe, WCAG 2.1 AA) en claro y en oscuro.
- **Texto del color de una categoría: tonos "tinta"** (`--feed-ink`,
  `--danger-ink`..., clases `text-*-ink`, `categoryInk` en `lib/category.ts`):
  al menos 4,6:1 sobre todos los fondos, también sobre su propio tinte al
  15 %, donde el color normal se quedaba en 2,2–4,2.
- **Campos e interruptores se distinguen del fondo**: su borde
  (`--field-border`) da al menos 3:1; con `--border`, en oscuro, el campo no
  se veía. El interruptor es uno solo, `ToggleSwitch.vue`; dentro de un
  `<label>` se cambia tocando la fila entera.
- **Tema elegido desde el primer pintado**: un script en línea de `index.html`
  pone `data-theme` antes de que arranque la app (sin él, con el móvil en
  claro y la app en oscuro, cada apertura empezaba en blanco), y
  `color-scheme` lleva el tema a lo que pinta el navegador: el icono del
  calendario de los campos de fecha, el autorrelleno, las barras.
- **Móviles estrechos y letra grande**: nada se corta ni se pisa a 320 px ni
  con la letra del sistema agrandada; lo que no cabe salta de línea
  (`flex-wrap`), no se recorta. Lo comprueba `e2e/narrow-screen.spec.ts`.
- **Sombras solo en lo que se toca**: `.card` (contenedores: Ritmo,
  Estadísticas, formularios) lleva un borde fino sin sombra;
  `.card-interactive` (resumen del día, tarjetas de enlace, filas de
  vacunas) lleva la sombra en reposo y se eleva al pasar el ratón.
- **Números para leer** con `lib/formatNumber.ts` (`formatDecimal`,
  `formatHoursShort`, `formatDurationMinutes`): coma decimal en español,
  punto en inglés, espacio antes de la unidad ("3,9 h", "3 h 24 min"). Los
  campos de formulario no pasan por ahí (necesitan el punto).
- **`overflow-x: clip` en el contenedor de `App.vue`, no `hidden`**:
  `hidden` lo convierte en contenedor de desplazamiento y anula cualquier
  `position: sticky` de dentro sin avisar. Gracias a eso el día de la línea
  temporal se queda fijo arriba al bajar (`groupTimelineByDay` añade el
  recuento del día solo cuando el día está entero en la lista); lo comprueba
  `e2e/sticky-day.spec.ts`. Ese recuento (`DayCounts`) lleva los registros del
  día, los minutos de pecho (solo tomas `pecho` ya terminadas, de `started_at`
  a `ended_at`) y los ml de biberón (`amount_ml` de las `biberon`); el número
  de tomas no va porque ya lo dan las tarjetas del resumen. `DashboardView`
  lo escribe con `dayCountsText()` ("12 registros · 2 h 15 min pecho · 240 ml
  biberón"), cada parte solo si hubo, y se recalcula al cambiar de día. En la
  cabecera del día, la fecha va en un `whitespace-nowrap` y por debajo de 400 px
  se enseña `shortLabel` ("Mié 28 oct", de `formatWeekdayShortDateLabel`) en
  vez de la larga; el recuento, en `text-[0.65rem]`, es el que baja a dos líneas
  si no cabe (medido a 360 px: 214 px de ancho con "4 registros · 1 h 55 min
  pecho · 150 ml biberón", en una línea).
- **Tipografía**: Quicksand (redondeada, cálida) solo para titulares, servida
  con la app (`@fontsource-variable/quicksand`, sin Google Fonts: sin peticiones
  a terceros y disponible sin conexión desde la primera visita);
  el resto usa la fuente del sistema — carga instantánea y cifras
  tabulares (`tabular-nums`) para pesos, percentiles y horas.
- **Interactividad** — pasada inspirada en cómo se hizo en LudoDex/MIRA
  MarketLens, pero adaptada a esta app (ninguna de las dos usa
  Tailwind, así que nada es un copia-pega literal): `.btn-primary`/
  `.btn-ghost`/`.card-interactive` en `base.css` dan elevación al pasar
  el ratón y un `scale(0.96-0.985)` al pulsar, en vez de solo cambiar
  de color. `EntryCard.vue` añade `.card-interactive` con un anillo del
  color de su categoría al pasar el ratón, y la línea temporal entera
  entra/sale con un `TransitionGroup` (`entry-list-*` en `base.css`,
  global — no `scoped`, porque `TransitionGroup` aplica esas clases al
  elemento raíz de cada `EntryCard`, no dentro de su propio árbol de
  estilos). `AppHeader.vue` celebra un guardado con éxito con un
  bote-y-giro de un solo disparo en la marca (`@keyframes mark-pop`,
  distinto de los bucles `footprint-bob`/`heartbeat` ya existentes,
  usados solo en la pantalla de carga) — el mismo truco de
  "desactivar y reactivar en el siguiente frame" que usa LudoDex para
  poder repetir la animación en guardados seguidos. `ToastNotification.vue`
  gana un icono y un color por tipo (`toast.show(mensaje, 'error')`,
  antes todo salía en el mismo verde de éxito). Todo con su reserva
  bajo `@media (prefers-reduced-motion: reduce)`. Ronda posterior,
  explorada antes en un boceto interactivo con tres propuestas de
  botón eliminar comparadas en contexto: `DeleteButton.vue` separa la
  tapa del icono de cubo (el trazo del borde superior + asa) del resto
  del trazo en un `<path>` propio, con `transform-origin` en la
  esquina donde se abre - gira al hover como aviso pasivo antes de
  pulsar, con squish al hacerlo; el cierre de la fila en sí sigue
  siendo la misma transición `entry-list-leave` de siempre, sin tocar.
  `.btn-primary` gana un brillo diagonal de un solo barrido al hover
  (`::after` con gradiente, `translateX` de fuera a fuera). Los
  accesos de `ActionBar.vue` (sin ningún feedback propio hasta ahora,
  más allá del color del texto) inclinan su icono y suben el círculo
  ligeramente al pasar el ratón, vía clases `group-hover`/`motion-reduce`
  de Tailwind en vez de CSS aparte.
- **Jerarquía visual** — la pasada de interactividad de arriba no bastó por
  sí sola: la app seguía leyendo "plana" porque cada sección era el mismo
  bloque blanco de mismo tamaño apilado, sin nada que rompiera el ritmo.
  `TodaySummary.vue` (justo bajo la cabecera del bebé) resuelve eso con una
  fila de estadísticas de hoy en relleno sólido por categoría y cifras
  grandes (`font-display`) — el primer sitio de la página con una escala
  tipográfica real, no texto uniforme. Desde octubre de 2026 cada tarjeta
  lleva arriba la cifra y, pegado a ella, el icono en su círculo, y
  debajo, a todo el ancho, la etiqueta y el "hace…" (con la cifra dentro del
  círculo, este se ensanchaba y el texto se partía). Ese "hace…" cuenta desde
  que termina la toma o el sueño, no desde que empiezan (sin hora de fin,
  como el biberón, desde su hora). El fondo de `body` en
  `base.css` pasa de `--surface-sunken` plano a ese mismo tono más dos
  veladuras radiales fijas (`background-attachment: fixed`) en
  `--brand`/`--brand-teal` vía `color-mix()`, muy tenues, para que las
  tarjetas blancas lean como si flotasen sobre algo en vez de fundirse con
  el fondo. Los títulos de sección sueltos (Hitos, Línea temporal,
  Crecimiento) ganan una barrita de acento de color junto al texto.
- **`src/theme.ts` / `ThemeToggle.vue`**: claro/oscuro/sistema,
  persistido en `localStorage` (`pequedex_theme`) y aplicado antes del
  montaje en `main.ts` para que no parpadee el tema equivocado en la
  primera pintura. El oscuro no es un extra estético: es quien de
  verdad se usa de noche para las tomas. El propio cambio de tema lleva
  un barrido circular que crece desde el botón (View Transitions API +
  Web Animations API, con caída a cambio instantáneo si el navegador no
  la soporta o hay `prefers-reduced-motion`) — ver el docblock de
  `toggle()` en `ThemeToggle.vue` y las reglas `::view-transition-*` al
  final de `base.css`.
- **Mobile-first con hoja inferior**: `ActionBar.vue` (barra fija con
  los 5 registros rápidos, alcanzable con el pulgar) abre un
  `BottomSheet.vue` por encima del contenido en vez de un formulario
  que empuje la página — mismo patrón que cualquier app nativa. Los
  `<select>` de tipo (toma/pañal/sexo) son `SegmentedControl.vue`, no
  desplegables. `src/lib/bodyScrollLock.ts` bloquea el scroll del
  `body` mientras cualquier hoja está abierta (mismo arreglo que
  LudoDex's `GameDetailModal` para el mismo fallo: un dedo sobre el
  fondo oscuro movía el dashboard por debajo) — vive en un módulo
  aparte, con contador de referencias, porque `DashboardView.vue`
  tiene varias `BottomSheet` montadas a la vez y el estado de
  `<script setup>` no se comparte entre instancias de un componente.
- **`PasswordField.vue`** — todos los campos de contraseña (login,
  registro y su confirmación) llevan el icono de ojo para mostrar/
  ocultar, no solo el de login.
- **`EntryCard.vue` / `CategoryIcon.vue` / `src/lib/category.ts`** —
  la tarjeta compartida por línea temporal y crecimiento, con su franja
  de color por categoría. El `badge` del componente (existía ya, sin
  usuario ninguno) ahora sí tiene uno: `entryDuration()` en
  `DashboardView.vue` rellena el hueco a la derecha del título/hora en
  las entradas de sueño y en las tomas al pecho con duración indicada,
  con su duración ("2h 15min") calculada desde `started_at`/`ended_at`
  (sueño: hasta ahora mismo si sigue en curso, sin `ended_at`; toma: nada
  si no se indicó duración, no hay concepto de "en curso" para una toma)
  - antes solo se veía la hora de inicio. El propio badge lleva ancho
  mínimo y texto centrado, no solo `whitespace-nowrap` - sin esto,
  "15min" y "2h 15min" generaban píldoras de anchos muy distintos, que
  no se leían alineadas entre sí fila a fila. Las clases de Tailwind por
  categoría (`text-feed`, `bg-feed/15`, …) están en `category.ts` como
  tablas de
  búsqueda literales, no interpoladas (`` `text-${category}` ``): el
  escáner de Tailwind solo detecta nombres de clase que aparecen tal
  cual en el código fuente. Los iconos de `CategoryIcon.vue` (toma,
  sueño, pañal, hito) se rediseñaron tras comparar dos bocetos con
  Odei: biberón de trazo grueso con la línea de nivel de leche, luna
  llena rellena con dos destellos, funda de pañal redondeada con el
  pliegue lateral, y la estrella de hito redibujada con las puntas más
  largas (una estrella de 5 puntas lee más pequeña que un círculo del
  mismo tamaño de caja por sus huecos cóncavos, así que escalar solo
  el chip que la contiene no bastaba). Ajuste posterior encontrado en
  vivo: el pañal con `rx=6` sobre un rectángulo de 13 de alto se leía
  casi como un círculo al tamaño real de la app (19-22px, no los
  48-56px del boceto de muestra) — `rx=4` para que se note que es una
  funda, no un óvalo. Crecimiento se queda con el icono de siempre; de
  varias alternativas exploradas (regla, báscula, barras) ninguna lo
  mejoraba.
- **Hitos como diario interactivo** — los hitos no usan `EntryCard`, y su
  detalle ya no es una `BottomSheet` más: es el único de los cinco
  registros con categoría, reacciones y un visor propio a pantalla
  completa, porque es el único pensado para volver a mirarlo, no solo
  para consultarlo.
  - **`MilestoneStories.vue`** — fila de círculos con anillo degradado
    (foto o emoji de categoría dentro,
    `src/lib/milestoneCategory.ts` como tabla de búsqueda literal,
    mismo motivo que `category.ts` para las clases de Tailwind) más un
    círculo "+" para crear uno nuevo, estilo Instagram Stories — sube
    los hitos arriba del todo del dashboard en vez de dejarlos
    enterrados tras la línea temporal y el crecimiento. Sustituye a la
    cuadrícula original (`MilestoneCard.vue`, eliminada por completo,
    no queda como código muerto sin usar).
  - **Formulario guiado, no en blanco** — "+ Hito" pide primero la
    categoría como chips (no `SegmentedControl.vue`: sus columnas
    iguales no dejan sitio a 5 etiquetas en español en un móvil de
    360px). Elegir una sugiere un título (`selectMilestoneCategory()`
    en `DashboardView.vue`, que solo sobrescribe el título si sigue
    vacío o es su propia sugerencia anterior — nunca pisa lo que el
    usuario ya escribió) y cambia el *placeholder* de la descripción a
    una pregunta concreta por categoría
    (`dashboard.milestoneForm.categoryPrompts.*` en los locales).
  - **`MilestoneStoryViewer.vue`** — pantalla completa, no una hoja:
    foto sin recortar (`object-contain`) o un degradado del color de
    "hito" con el emoji de la categoría en grande si no hay foto.
    Navegación entre hitos por gesto (`touchstart`/`touchend`, sin
    librería), flechas y teclado (←/→/Escape). `DashboardView.vue`
    guarda el id del hito que se ve (`viewingMilestoneId`), no el
    objeto — un `computed` lo busca en `babies.milestones` en cada
    render, así que sobrevive a un refetch (tras dar un "me encanta") y
    se cierra solo si el id deja de existir en la lista (borrado desde
    el otro cuidador). Reutiliza `bodyScrollLock.ts`. Su botón "Editar"
    reutiliza el mismo formulario de "+ Hito" (`openMilestoneEdit()`),
    precargado con los datos actuales incluida la categoría.
  - **Reacciones** — un corazón en el visor llama a
    `babies.toggleMilestoneLike()`, que sigue el mismo patrón de
    "refetch tras mutar" que el resto del store. Quién ha reaccionado
    se ve como una pila de `UserAvatar.vue` con sus nombres debajo del
    corazón.
- **Portada "Hoy con {nombre}"** — la tarjeta del bebé (arriba del
  dashboard) muestra un titular con su edad en vez de solo su nombre:
  `src/lib/babyAge.ts` calcula días (hasta que cumple un mes) o semanas
  desde `birth_date`, o la cuenta atrás hasta `due_date` si aún no ha
  nacido — parseando ambas como fecha de calendario local, no con `new
  Date(iso)` directamente, que trata una fecha sin hora como medianoche
  UTC y puede desplazar el día según la zona horaria de quien mire la
  app. El corte entre días y semanas (`underOneMonth` en
  `BabyAgeInfo`) compara contra la fecha real en la que el bebé cumple
  un mes (`oneMonthAfter()`, el mismo día del mes siguiente al
  nacimiento), no un proxy fijo de "30 días" - un bebé nacido un 31 no
  cambia a semanas antes de tiempo según cuántos días tenga el mes de
  nacimiento. El nombre del bebé pasa a la etiqueta pequeña ("Hoy con
  Violeta"); tocarla sigue desplegando el panel de invitación igual
  que antes. El botón de ajustes (antes con el sexo y la fecha como
  su propia etiqueta, repitiendo lo que la tarjeta ya mostraba) pasa a
  ser solo un icono de lápiz, a la izquierda del chip de sexo
  (`heroSexLabel`, emoji incluido: "🌸 Niña"/"💙 Niño") — ambos viven
  en un bloque posicionado en la esquina (`absolute top-5 right-5`),
  no dentro del botón principal, para que este último pueda ocupar el
  ancho completo de la tarjeta. La fecha de nacimiento (`heroDateLabel`)
  se coloca a la misma altura que la edad, no debajo (`items-baseline`
  para que ambas líneas de texto compartan línea base), y llega hasta
  el borde derecho real de la tarjeta con `justify-between` — antes
  vivía dentro de un botón de ancho `flex-1` compartiendo fila con el
  icono/chip, así que solo llegaba hasta donde empezaba esa columna,
  no hasta el borde real. El propio texto de la fecha usa formato
  largo (`{ day: 'numeric', month: 'long', year: 'numeric' }` en
  `toLocaleDateString()`, no la llamada sin opciones): "Nació el 31 de
  agosto de 2026", no "31/8/2026" — `Intl` añade los conectores
  "de...de" en español solo, sin tener que escribirlos a mano.
  El día que la cuenta atrás llega a 0, el titular numérico se
  sustituye por el texto especial `t('dashboard.hero.countdownToday')`
  ("¡Puede ser hoy!") — reportado en vivo a ~355-360px de ancho real
  (pantallazo de móvil): esa frase, más larga que un simple número +
  unidad, compartía fila con `heroDateLabel` (que sigue mostrando
  "Fecha prevista: ..." aunque sea justo hoy) vía `justify-between`
  sin envolver, así que se veía forzada a partirse en tres líneas
  dentro del hueco estrecho que quedaba. Bajar el tamaño de letra no lo
  arreglaba (la fecha en `whitespace-nowrap` seguía comiéndose casi
  todo el ancho); el fix real fue añadir `flex-wrap` a esa fila —
  cuando el titular y la fecha no caben en la misma línea, la fecha
  entera baja como bloque a una segunda línea en vez de partir palabras
  del titular en una tercera. No cambia nada en el caso numérico
  normal ("12 días" + fecha), que ya cabía de sobra en una sola línea.
- **`DailyRhythm.vue`** — franja de 00 a 24h con los tramos de sueño y
  las marcas de toma/pañal de *hoy* (el día de calendario, no las
  últimas 24h en bruto), calculada en el propio componente a partir de
  la `babies.timeline` que el dashboard ya pedía — ninguna llamada
  nueva a la API. Una siesta sin `ended_at` (en curso) se recorta a
  "ahora" en vez de extenderse hacia el resto del día, que todavía no
  ha pasado. Gana flechas prev/next (la de avanzar se desactiva en
  "hoy") para navegar a días anteriores, y un **selector de fecha**: el
  título del día, con un icono de calendario al lado para que se vea que
  es pulsable (decorativo, `aria-hidden`; el nombre accesible lo lleva el
  input), abre el calendario del navegador (un
  `<input type="date">` transparente encima del título, igual que los
  demás selectores de fecha de la app; el toque lo abre solo en el móvil
  y `showPicker()` en el escritorio), con `min` en el nacimiento del bebé
  y `max` en hoy. Emite `select(day)`, que ignora un valor vacío, el día
  que ya se ve o uno fuera del rango, y `onRhythmSelectDay()` del
  Dashboard vuelve a comprobar el rango (el valor también se puede
  escribir a mano) y pide la línea de ese día. La tarjeta de vitamina D
  y las predicciones siguen al día elegido igual que con las flechas.
  Recibe `day`/`isToday` como
  props en vez de calcular siempre "hoy" internamente, y
  `DashboardView.vue` guarda el día mostrado en `rhythmDate`
  (reseteado a hoy en cada `loadBabyData()`). Mientras se ve "hoy"
  sigue leyendo de `babies.timeline` (el sondeo de 15 s, sin tocarlo); al
  navegar a otro día pasa a `babies.dayTimeline`, pedido aparte vía
  `fetchDayTimeline(date)` contra el nuevo parámetro `?date=` de
  `TimelineController@index` (ver `api/README.md`), que devuelve todo
  lo que se solape con ese día sin el límite habitual de "las N más
  recientes". Nuevo `lib/localDate.ts` para esta aritmética de fechas
  en hora local, no UTC — la ventana `[00:00, 24:00)` que ya usaba
  `DailyRhythm.vue` es local, así que la fecha que se compara y se
  manda al backend tiene que estarlo también. Bug real encontrado en
  vivo: las marcas de toma/pañal (barras de 5px) posicionaban su borde
  izquierdo en el `left: X%` exacto en vez de su centro, así que se
  veían desplazadas unos píxeles a la derecha de la hora real —
  corregido con `-translate-x-1/2`; los segmentos de sueño no lo
  necesitan, su ancho ya representa la duración real. Seguía
  reportándose el mismo desajuste tras ese arreglo: la propia escala
  ("0h/6h/12h/18h/24h" bajo la gráfica) usaba `flex justify-between`
  sobre texto de ancho desigual, que reparte espacio por hueco entre
  cajas de texto en vez de por posición porcentual, así que
  "6h"/"12h"/"18h" no caían en su 25%/50%/75% real - verificado en el
  DOM tras el arreglo (`getBoundingClientRect()` de cada etiqueta
  contra la barra). Pasan a posicionarse por el mismo porcentaje
  absoluto que las marcas: 0h/24h ancladas a los bordes del contenedor
  (son los límites del día, no puntos a centrar), 6h/12h/18h centradas
  con `-translate-x-1/2` igual que las marcas. "Línea temporal"
  (`DashboardView.vue`) reutiliza ahora ese mismo `rhythmDate`/
  `rhythmTimeline` en vez de leer `babies.timeline` directamente: gana
  los mismos separadores de día (nuevo computed `groupedTimeline`) y
  queda filtrada al día navegado, en vez de tener su propio selector
  duplicado. Las tarjetas de predicción de próxima toma/próximo sueño
  se ocultan mientras no se está en "hoy" (`v-if="... && isRhythmToday"`),
  ya que estiman algo relativo a "ahora", no a un día ya cerrado. Bug
  real reproducido en producción, no solo local: al navegar a un día
  pasado, "Línea temporal" mostraba también entradas de la madrugada
  del día siguiente. `babies.dayTimeline` es deliberadamente más ancho
  que el día exacto (empieza un día antes para no cortar un sueño que
  cruza medianoche), calculado por el backend en límites UTC, no en la
  zona horaria del navegador — con una zona por delante de UTC (Europe
  /Madrid, UTC+1/+2) esa ventana se traduce a un tramo local que
  empieza antes y termina después del día pedido. `DailyRhythm.vue` ya
  recortaba esto por su cuenta para las barras (`[start, end)` en hora
  local); "Línea temporal" renderizaba la respuesta del backend tal
  cual. Nuevo `visibleTimeline`: en un día pasado, filtra
  `rhythmTimeline` a los límites locales exactos del día antes de
  agrupar - mismo recorte que `DailyRhythm.vue`, aplicado también aquí.
  `TodaySummary.vue` (la fila de tarjetas tomas/sueño/pañales bajo la
  cabecera del bebé) reutiliza igual `rhythmDate`/`rhythmTimeline` —
  antes recalculaba siempre contra "ahora" internamente, así que
  navegar a un día anterior movía "Ritmo"/"Línea temporal" pero dejaba
  estas tarjetas ancladas al recuento de hoy. Recibe `day` como prop
  (mismo patrón que `DailyRhythm.vue`) y calcula su ventana
  `[00:00, 24:00)` contra ese día en vez de contra `new Date()`; el
  recorte de un sueño en curso sigue usando `now` como su `ended_at`
  implícito (no hay otro dato), pero ya no necesita distinguir
  hoy/no-hoy explícitamente: el propio recorte contra `[start, end]`
  del día lo deja dentro de sus límites igual en cualquier caso. Las
  etiquetas pierden la coletilla "hoy" ("tomas hoy" → "tomas") al dejar
  de ser cierta siempre. El orden de las secciones del dashboard también
  cambió: "Hitos" pasó a ir justo debajo de las tarjetas resumen, con la
  predicción de próxima toma/sueño ahora por debajo de "Hitos" en vez de
  por encima (mismo bloque `template v-if="isBorn"`, sin ningún cambio
  de lógica en las condiciones `v-if` de cada sección, solo su orden).
- **`EntryCard.vue`** cambia el borde de color fino por un lavado de
  fondo del color de categoría (`categoryBg`, ya existente) en toda la
  fila; el icono pasa a un chip semitransparente (`bg-surface/70`) para
  no perderse contra ese mismo fondo. `categoryBorder` se retira de
  `category.ts` al quedarse sin ningún uso. Nueva prop opcional
  `swatchColor` (más tarde retirada, ver el párrafo del icono de caca
  al final de esta misma entrada) — un círculo pequeño junto al título,
  usado por la fila de un pañal sucio con color indicado ("Pañal
  (Sucio) ●", vía nueva función `entryColorSwatch()` en
  `DashboardView.vue`); `undefined` en cualquier otro caso (pañal
  mojado, o color sin indicar) no renderiza nada, no un punto vacío.
  `lib/diaperResidueColor.ts` extrae el mapa color→hex que ya usaba el
  selector de "+ Pañal" a un módulo propio, compartido ahora por ambos
  sitios. Segunda prop opcional, `dropletColor` — un icono de gota
  (mismo `<path>` que ya usaba el
  botón de rotura de bolsa de aguas en `ContractionsView.vue`), no el
  círculo plano de `swatchColor`, porque está ilustrando un líquido: la
  fila de una toma de pecho la lleva siempre, dorada para calostro
  (color real) o blanca para leche (`lib/milkType.ts`, mismo patrón que
  el mapa de pañales) - a diferencia del punto de pañal, aquí no hay
  "sin indicar" que ocultar, el tipo de leche es obligatorio en una
  toma de pecho. La gota blanca lleva contorno propio
  (`stroke="currentColor"` con `text-text-muted`, el relleno real solo
  en `fill`) para seguir siendo visible sobre el fondo claro de la
  propia fila - un relleno blanco puro sin contorno se perdía contra
  `bg-feed/15` en tema claro. Ampliado tras un reporte en vivo: solo
  cubría el pecho, dejando el biberón y cualquier toma de pecho
  registrada antes de que `milk_type` existiera (esas filas tienen
  `null` para siempre, nada las rellena solo) sin gota - un hueco que
  se leía como inconsistente en una línea temporal real con historial
  mixto. `entryMilkDroplet()` da a un biberón la misma gota blanca que
  "Leche" directamente (no tiene el campo, pero sigue siendo leche -
  fórmula o extraída, ambas blancas) y a una toma de pecho con
  `milk_type: null` el mismo blanco por defecto, igual que ya asume el
  propio formulario "+ Toma" al crear una nueva. Solo una toma sólida
  se queda sin gota, al no ser leche en absoluto. El propio selector de
  "Calostro"/"Leche" en "+ Toma" ganó luego la misma gota, no solo el
  texto: deja de ser un `SegmentedControl` genérico (texto plano) y
  pasa a un control a medida con la gota + etiqueta por botón (mismo
  `<path>`/colores que la de la línea temporal, vía
  `feedMilkTypeOptions`), para que el cuidador ya sepa qué aspecto va a
  tener antes de guardar. El propio selector de tipo de pañal
  (Mojado/Sucio/Ambos) ganó el mismo tratamiento: deja de ser un
  `SegmentedControl` de texto y pasa a tres botones a medida con
  iconos - una gota amarilla de pipi fija (`DIAPER_PEE_COLOR`, nuevo en
  `lib/diaperResidueColor.ts`) para "Mojado", un icono de caca teñido
  con `diaperPoopIconColor` (el color de heces ya elegido debajo, o
  marrón mientras no se haya elegido ninguno) para "Sucio", y los dos a
  la vez sin texto para "Ambos" (con `aria-label` propio, ya que el
  texto se retira ahí). Esto reemplazó por completo el punto plano de
  `swatchColor` en `EntryCard.vue`: la prop se retira y en su lugar
  llega `poopColor`, un icono nuevo - un remolino de cuatro círculos
  apilados de radio decreciente, no un `<path>` dibujado a mano (según
  la propia guía de diagramado del proyecto, una forma decorativa
  compleja pide simplificarse a primitivas) ni el emoji 💩 literal (no
  se puede teñir de un color arbitrario de forma fiable entre
  navegadores). `entryPeeDroplet()`/`entryPoopColor()` en
  `DashboardView.vue` calculan qué icono(s) lleva cada fila de pañal en
  la línea temporal, mismo criterio que el propio formulario: gota para
  mojado/ambos, caca (con el mismo *fallback* a marrón) para
  sucio/ambos. Tercera prop opcional, `emoji` - genérica, no específica
  de sueño, a diferencia de `dropletColor`/`poopColor`: aquí sí es
  literalmente el emoji 💤 (`entrySleepEmoji()` en `DashboardView.vue`),
  porque no hay ningún color que comunicar, mismo criterio que ya usa
  `lib/milestoneCategory.ts` para los hitos - "emoji, no un set de
  iconos". Solo se pasa para un sueño ya terminado - uno en curso (sin
  `ended_at`) no lo lleva, porque ese tiene su propio botón "Finalizar"
  en vez de pastilla (ver más abajo), y es ahí donde vive su 💤 ahora.

  Estos tres (`dropletColor`/`poopColor`/`emoji`) vivían junto al
  título, en una fila aparte del `badge` de duración - duplicaban
  conceptualmente la info de "tipo/estado" que ya llevaba la propia
  pastilla al lado. Se movieron dentro de ella, DESPUÉS del texto: la
  duración/estado es el dato principal que se lee primero, el icono un
  detalle que lo acompaña al final, no al revés (orden anterior: icono
  antes que texto). La pastilla ahora renderiza `badge` (texto) +
  icono(s) cuando hay duración, o solo icono(s) sin texto cuando no la
  hay - un pañal, que nunca tuvo duración ni, hasta ahora, pastilla
  propia. El color real de cada icono se mantiene (no se vuelve
  monocromo de categoría); `min-w-11` (el ancho mínimo que alinea
  "15min"/"2h 15min" entre filas, reducido desde `min-w-14` y con texto
  más pequeño, `text-[0.7rem]` en vez de `text-xs`, para dejarle más
  peso visual a la hora de al lado - que a su vez sube de `text-xs` a
  `text-sm`) solo se aplica cuando hay texto, para que una pastilla
  solo-icono se encoja a su contenido en vez de arrastrar ese hueco
  vacío. Centrado del contenido dentro de la pastilla verificado con
  `getBoundingClientRect()` en vivo (hueco izquierdo = hueco derecho),
  no solo a ojo sobre una captura recortada - ya nos habíamos
  equivocado una vez antes confiando solo en eso.

  La prop `emojiPulsing` que existía para animar el 💤 de un sueño en
  curso se retiró por completo: ya no hace falta, porque ese 💤 ya no
  vive aquí - vive dentro del propio botón "Finalizar"
  (`DashboardView.vue`, junto a `entrySleepPulsing()`), con la misma
  animación de "respirar" movida con él a un `<style scoped>` propio de
  esa vista.
- **`ActionBar.vue`** pasa de barra plana pegada al borde inferior a
  una pastilla flotante (`rounded-full`, sombra propia, margen lateral)
  — se siente a controles de una app nativa, no a la barra de acciones
  de un formulario web. Bug real encontrado en vivo: vivía renderizada
  al final de todo el contenido con `position: sticky`, así que solo
  empezaba a "pegarse" con el scroll casi en el fondo del dashboard, no
  flotaba de verdad sobre la línea temporal ni nada anterior. Se
  teletransporta a `<body>` y pasa a `fixed` (mismo patrón que los
  botones flotantes de `ContractionsView.vue`, para no depender de que
  ningún ancestro tenga `transform`), envuelta en su propio
  `mx-auto max-w-md` ya que fuera del flujo normal pierde el contexto
  de ancho que le daba su contenedor.
- **`isBorn`** (`DashboardView.vue`, `babyAgeInfo.value.type ===
  'born'`) es la única fuente de verdad para "hay un bebé real que
  trackear" - condiciona todo lo que va después de la tarjeta de
  "Contador de contracciones" (estadísticas de hoy, ritmo, sueño de la
  semana, línea temporal, predicciones, crecimiento, hitos, la propia
  `ActionBar`): antes solo esa tarjeta miraba `birth_date`, y el resto
  se veía igual con o sin bebé nacido. Cubre tanto la falta de
  `birth_date` como una `birth_date` futura (fecha elegida de
  antemano, o una fecha prevista puesta en el campo equivocado) -
  `getBabyAge()` clasificaba antes ese segundo caso como "nacido, día
  0" en vez de "en camino".
- **`WeeklySleep.vue`** — una barra por cada uno de los últimos 7 días
  de calendario con las horas de sueño totales de ese día. Vivía en el
  Dashboard, justo bajo el "Ritmo de hoy"; se movió a Estadísticas
  (sección "Sueño", ver más abajo) por duplicar casi del todo
  "Tendencia semanal" mientras competía por espacio con el registro
  rápido del día a día. `src/lib/sleepHistory.ts` (con tests propios)
  hace el reparto: un sueño que cruza la medianoche se cuenta en ambos
  días proporcionalmente a lo que ocupó en cada uno, no entero en el
  día en que empezó, y uno en curso se recorta a "ahora" en vez de
  extenderse al resto del día. La altura de las barras se escala contra
  el propio máximo de la semana (con un suelo de 8h) para que una
  semana tranquila no salga toda "llena" contra un techo arbitrario. El
  componente en sí no cambió al moverlo - solo quién lo alimenta:
  `babies.statsSleeps` (el histórico completo que `StatsView.vue` ya
  tenía cargado) en vez de `babies.recentSleeps`, una ventana de 9 días
  que existía solo para esto. Sin ningún otro consumidor,
  `recentSleeps`/`fetchRecentSleeps()` y su sincronización en
  `createSleep`/`updateSleep`/`deleteSleep` se eliminaron del store.
  El export a PDF, que antes no incluía este bloque en absoluto, ahora
  sí - `StatsView.vue` recalcula los mismos 7 días con
  `summarizeSleepByDay(babies.statsSleeps, 7)` (la misma función pura
  que usa el propio componente) y los manda como `dailySleep` en
  `buildStatsExportPayload()`; el backend los etiqueta por día de la
  semana (`CarbonImmutable::translatedFormat('D')`, "lun.") y
  reutiliza el partial `weekly-trend-bars.blade.php` que ya pintaba
  "Tendencia semanal" - mismo tipo de barra horizontal, sin necesidad
  de un partial nuevo.
- **Onboarding sin cuenta accesible** — un usuario recién registrado
  sin bebé todavía no tenía forma de cerrar sesión ni de abrir "Tu
  cuenta": ambos botones de `AppHeader.vue` exigían
  `auth.user && babies.current`, y la propia hoja de "Tu cuenta" vivía
  dentro de la rama de `DashboardView.vue` que solo se monta con un
  bebé ya creado. La hoja sube a un nivel disponible en cualquier
  estado del onboarding, y ambos botones pasan a depender solo de
  `auth.user`.
- **`lib/timelineEntry.ts`** — la lógica de presentación de cada fila
  de "Línea temporal" (qué icono/color/badge le toca, si la marca de
  tiempo trasera va a una línea o a dos, el recorte a un día local
  exacto y el agrupado con separadores) sale de `DashboardView.vue` a
  funciones puras propias, testeadas sin montar el componente ni i18n
  de verdad. `entryTitle()`/`entryDiaperSizeLabel()` reciben la propia
  `t()` de vue-i18n como parámetro (y, `entryTitle()`, dos funciones
  más para resolver la etiqueta de lado/tipo de pañal) en vez de leerla
  de un closure, precisamente para poder pasarle un mock en los tests.
  `DashboardView.vue` sigue siendo quien las llama - unas pocas
  funciones finas (`entryTitleFor`, `formatTimeFor`...) cierran sobre
  sus propios refs (`t`, `sideLabels`, `dateLocale`...) para que la
  plantilla no tenga que cambiar. `filterTimelineToDay()` (solo para
  días pasados - "hoy" no se filtra) se queda con lo que ocupa parte
  del día, no solo lo que empieza en él: una toma/sueño de la víspera
  que sigue pasada la medianoche también sale (sueño sin `ended_at` =
  en curso hasta ahora; toma sin `ended_at` y pañal = puntuales). Para
  que esa entrada arrastrada no abra una segunda cabecera con la
  víspera, `groupTimelineByDay()` acepta un `fixedDay` opcional que
  agrupa toda la lista bajo el día elegido.
- **Marca de tiempo trasera de "Línea temporal" a dos líneas** en un
  sueño finalizado o una toma de pecho con duración cargada: antes
  mostraba solo la hora de inicio (`item.entry.at`, que siempre es
  `started_at`, usada para ordenar la lista). Nueva prop opcional
  `metaEnd` en `EntryCard.vue` — cuando llega junto a `badge` (la
  propia duración, mismo `v-if` que ya decide si hay algo que mostrar
  ahí), la marca pasa de una línea a dos: arriba la hora en la que
  termina/finaliza (`metaEnd`), abajo la hora en la que empieza/inicia
  (`meta`) - sin `metaEnd`, sigue siendo la única hora de siempre.
  `entryEndTime()` en `DashboardView.vue` usa la misma condición exacta
  que `entryDuration()` (su propio badge), así que las dos aparecen y
  desaparecen juntas. Ambas líneas usan el mismo tamaño y peso
  (`text-sm font-bold`) - la primera versión hacía la de abajo más
  pequeña, pero con dos horas una al lado de la otra no hay una
  "principal" que deba destacar más que la otra.
- **Separador de día con el nombre de la semana** en "Línea temporal"
  (`groupedTimeline`, `DashboardView.vue`): "6 de octubre de 2026" pasa
  a "Martes 6 de octubre" — `weekday: 'long'` delante en vez de
  `year: 'numeric'` detrás. `Intl` en es-ES devuelve el día de la
  semana en minúscula y con una coma ("martes, 6 de octubre");
  `formatDaySeparatorLabel()` quita la coma y capitaliza la primera
  letra en vez de montar la cadena a mano campo a campo, para que el
  mismo código sirva igual con el inglés (que ya llega capitalizado).
- **"Estadísticas" (`StatsView.vue`)**: la carga pasa de un simple
  "Cargando" de texto a la misma animación de marca que ya usaba
  `DashboardView.vue` (`<AppMark full wiggle-toes beat-heart :size="72" />`
  sobre el texto) - quedaba fuera de tono frente al resto de la app.
  El `<main>` pasa de `pb-28` a `pb-10`: ese relleno inferior compensa
  en Contracciones/Dashboard una barra fija al fondo (el temporizador,
  la barra de accesos) que "Estadísticas" nunca ha tenido, así que se
  quedaba como un hueco de sobra sin nada que despejar - mismo valor
  que ya usa `SoundsView.vue`, la otra página sin barra fija.

## Marca de la pestaña

`index.html` traía sin tocar el `<title>Vite App</title>` y el favicon
genérico de Vue del scaffold inicial — quedó así varios bloques de
trabajo hasta notarlo. Un primer icono propio (trazo lineal, estilo
Feather, en `AppHeader.vue` y `favicon.svg`) resultó demasiado
ambiguo a tamaño de pestaña — no se distinguía qué representaba. Se
sustituyó por el emoji 👶 directamente: en la cabecera como texto
junto al nombre, y en `favicon.svg` centrado sobre un `<svg>` sin más
decoración — un emoji ya está diseñado para leerse con claridad a
tamaños minúsculos, cosa que un icono de trazo propio no garantiza.
`src/i18n.ts` mantiene `<html lang>` sincronizado con el idioma activo
(accesibilidad/SEO), no solo el `lang="es"` estático de `index.html`
que sirve de valor por defecto antes de que cargue el JS.

Ese emoji 👶 tampoco era definitivo: `AppMark.vue` lo sustituye por una
marca propia (huella de bebé con un corazón marcado en la planta) en el
mismo degradado `--brand` → `--brand-teal` que ya usa el resto de la
app, así que se retiñe sola con el sexo del bebé y el tema sin ningún
color nuevo que mantener. Expone dos pesos de la misma forma en vez de
forzar una sola a todos los tamaños: completa (con los cinco dedos)
para la cabecera y la pantalla de carga, y una reducida (sin dedos)
para `favicon.svg`, comprobada a 16-32px reales — ahí los dedos se
emborronaban en una mancha en vez de leerse como tales. La pantalla de
"Cargando…" del dashboard anima el mark (el corazón late con su propio
ritmo, la huella hace un ligero rebote de paso) en lugar de mostrar
solo texto, respetando `prefers-reduced-motion`. Como con la identidad
visual original, se propuso primero como maqueta con varias direcciones
y se aprobó antes de tocar código real.

La "suela" de la marca (el óvalo grande) era hasta ahora una elipse
lisa (`<ellipse>`). Sustituida por un `<path>` que conserva la misma
curvatura en la parte de arriba pero cierra en un remate más estrecho
y redondeado en el borde inferior, sugiriendo un tobillo en vez de
terminar en el punto natural de la elipse — encontrada a base de
varias vueltas: un primer intento con una cintura simétrica a la
altura del corazón se leía como una calavera (cuencas de ojos), y un
segundo intento con estrechamiento continuo desde arriba se leía como
un cono de helado. La forma final mantiene el óvalo pleno del
original en los dos tercios de arriba y solo curva hacia dentro en el
tercio inferior. El mismo `<path>` vive en tres sitios que dibujan la
marca por separado y hay que mantener sincronizados a mano —
`AppMark.vue`, `favicon.svg` y el logo del PDF de exportación de
contracciones (`ContractionsExportController.php`, que no puede
referenciar el SVG de `web/` porque genera el documento en el
backend) — no hay un origen único del que se generen los otros tres.

Los iconos PNG derivados (`favicon-32.png`, `favicon.ico`,
`apple-touch-icon.png`, `icons/icon-192.png`, `icons/icon-512.png`,
`icons/icon-maskable-512.png`) no se regeneran con ninguna herramienta
del proyecto — no hay `sharp`/`svgexport` ni Inkscape/ImageMagick entre
las dependencias — se renderizaron a mano con Edge en modo headless
(`--screenshot`) contra una página que reproduce el mismo SVG a
tamaño/padding/fondo variables por icono. `--window-size=32,32` colgó
el proceso de forma reproducible (el renderer nunca llega a escribir
el PNG ni el proceso sale solo) mientras que 16/180/192/512 sí
funcionaron sin problema — se esquivó renderizando a 256px y
reescalando a 32/16px con `System.Drawing` desde PowerShell, y
montando `favicon.ico` a mano en Node (cabecera ICO estándar con las
dos imágenes PNG embebidas tal cual, formato que tanto Windows como
los navegadores aceptan).

## Barra de estado en la app instalada

Reportado en vivo: al abrir la app ya instalada como PWA en Android, la
barra de estado (el borde superior, encima de `AppHeader.vue`) se veía
de un color distinto al fondo real de la cabecera — costura visible en
vez de una sola superficie continua. Causa: `<meta name="theme-color">`
en `index.html` estaba fijo en el rosa de marca (`#a65a6b`, el color de
acento que usan los botones), mientras que la cabecera en sí usa
`--bg` (crema en claro, casi negro en oscuro) — Android pinta la barra
de estado de una PWA instalada con `theme-color`, no con el color de
fondo real de la página, así que el desajuste era constante en los dos
temas, no solo en uno.

`index.html` pasa de una única etiqueta fija a tres: una
`#theme-color-override` sin `media`, vacía de partida (un
`content=""` es inválido y el navegador la ignora, cayendo a la
siguiente que sí matchee) y dos más con `media="(prefers-color-scheme:
light/dark)"` reflejando `--bg` de cada tema — mismo patrón de "el
`data-theme` explícito gana, si no hay ninguno manda el sistema
operativo" que ya usa `base.css` para el resto de la paleta.
`theme.ts` → `applyTheme()` rellena esa etiqueta `#theme-color-override`
con el `--bg` del tema elegido a mano cuando el usuario toca
`ThemeToggle` (o la vacía de nuevo al volver a "según el sistema"), en
vez de depender solo de las dos etiquetas con `media` — esas no saben
nada de un `data-theme` explícito que contradiga la preferencia real
del sistema operativo. `manifest.webmanifest` también tenía su propio
`theme_color` fijo en el mismo rosa (usado por Android para la barra de
estado durante el splash de arranque, antes de que cargue ni CSS ni
JS) — pasa a `#fbf7f2`, igual que `background_color` (que ya usaba ese
mismo crema), así que la superficie es consistente también en ese
primer instante, sin esperar a que `theme.ts` corra.

## Tema según el sexo del bebé

`DashboardView.vue` calcula `themeSex` y pone `data-sex="nino"/"nina"/
"combo"` en `<html>` (se quita al desmontar la vista, p. ej. al cerrar
sesión). Cambia al momento al tocar el `SegmentedControl` del sexo, sin
esperar a "Guardar": mientras la hoja de ajustes está abierta usa el
valor todavía sin guardar del formulario; el resto del tiempo usa el
valor ya guardado del bebé. `base.css` retinta solo
`--brand`/`--brand-teal`/`--focus` (azul + verde salvia para "nino",
rosa/berenjena + malva para "nina"), con su propia variante clara y
oscura cada uno — el resto de tokens (fondo, texto, y los colores por
categoría de registro) no cambian: esos identifican lo que se
registra, no de quién es el bebé. "combo" mezcla ambos temas — un
acento morado/malva en general, y un degradado azul→rosa explícito en
la propia tarjeta del bebé — para cuando no hay sexo elegido (o, en
broma, para gemelos de ambos sexos). Sin bebé todavía (login/registro/
onboarding) no se pone ningún atributo y se ve la paleta neutra
original (rosa empolvado + verde azulado).

## Notificaciones

`src/stores/toast.ts` + `src/components/ToastNotification.vue`, mismo
patrón que LudoDex y MIRA MarketLens: un único mensaje sin cola (mostrar
uno nuevo reemplaza al que hubiera y reinicia el temporizador de 3s),
montado una vez en `App.vue` para que cualquier vista pueda llamar a
`toast.show(...)`. Color fijo (no reactivo al tema claro/oscuro): flota
sobre lo que sea que muestre el dashboard en ese momento, y un tinte
traslúcido o dependiente del tema no se leería igual de bien sobre
cualquier fondo. Se usa para confirmar acciones que antes eran
silenciosas — borrar una entrada, guardar sexo/fecha de nacimiento,
regenerar el código de invitación, crear o unirse a un bebé — no para
el *éxito* de los registros rápidos (toma/sueño/pañal/hito), donde la
propia hoja cerrándose y la entrada apareciendo en su lista ya es
confirmación suficiente. Sí para su *fallo*: esos `onSubmit*` no
llevaban ningún `catch` — si `babies.createX(...)` fallaba (red,
validación...), no pasaba nada visible, la hoja se quedaba abierta sin
ninguna pista de qué había ido mal (encontrado en real: subir un hito
con foto se quedaba así de "colgado" en el móvil - ver `api/README.md`
sobre `docker/uploads.ini`). Ahora cada uno muestra
`t('dashboard.saveError')` por toast si falla.

**Deshacer.** `toast.show()` admite un botón (`ToastAction`): al borrar un
registro, una medida o una contracción el aviso dura 7 s en vez de 3, se
para mientras se toca o tiene el foco, y "Deshacer"
(`composables/useUndoAction.ts`) lo vuelve a apuntar; los registros y las
contracciones (`babies.restoreLog()`/`restoreContraction()`), también sin
conexión. Lo que no se puede recuperar pregunta antes: un hito (su foto se borra del todo)
en el propio visor, y vacunas y revisiones con `ConfirmDeleteButton.vue`
(dos toques; se arrepiente solo a los 4 s).

El contenedor del aviso (`role="status"`) está siempre en la página, vacío:
un lector de pantalla solo anuncia lo que aparece en una región que ya
existía.

## Referencias de sueño por edad

`lib/sleepReference.ts`: horas totales al día recomendadas
(`totalSleepReference()`, NSF 2015 / AASM 2016) y ventana de sueño
orientativa (`wakeWindowReference()`, Cleveland Clinic - no hay tabla
oficial), por edad en meses (`ageInMonths()`, mes medio de 30,4375
días). Estadísticas compara las medias del periodo (`compareToRange()`)
y el Dashboard usa `awakeSince()` para "despierto desde hace X" y, sin
historial suficiente para la predicción propia, una franja orientativa
para el siguiente sueño. Sin referencia a partir de 12 meses (ventana)
o 24 meses (total).

## Registro sin conexión

`lib/offlineQueue.ts` + `babies.createLog()`/`flushOfflineQueue()`. Sirve para
**crear** tomas, sueños, pañales y temperaturas, para **editarlos**, para
"Finalizar" y para borrar.

> **Local primero** (desde 2026-10-14). Estos guardados se escriben PRIMERO en el
> móvil (la cola) y se ven en la pantalla **al instante**; el envío al servidor va
> por detrás. Antes se intentaba la red primero, con 7 s de espera
> (`QUEUED_WRITE_TIMEOUT_MS`), y solo se encolaba si esa petición fallaba: con wifi
> sin internet, datos sin cobertura o Render despertando la API, la pantalla se
> quedaba ~7,4 s (medido en un navegador real) con el botón activo y sin ningún
> aviso. Los tests solo simulaban un corte instantáneo
> (`context.setOffline(true)`), que era el único caso que iba bien; ahora
> `e2e/offline-slow.spec.ts` prueba la **red colgada** y la **API lenta**.
>
> Tras guardar en local, `awaitVerdict()` le da al servidor `SYNC_GRACE_MS` (1,5 s)
> para contestar: si dice que no (p. ej. una hora de fin anterior a la de inicio)
> el error llega al formulario como siempre y no se avisa dos veces; si confirma,
> `'saved'`; si no ha contestado a tiempo, `'queued'` ("guardado en el móvil ·
> pendiente de enviar") y el envío sigue por detrás. Un rechazo que llegue DESPUÉS
> (nadie esperaba ya) se avisa desde `babies.rejectedNotice`, que escucha el
> Dashboard. Cada petición del envío espera hasta `FLUSH_REQUEST_TIMEOUT_MS`
> (20 s: margen para el arranque en frío de Render; si la conexión está muerta, se
> suelta y se reintenta en el siguiente sondeo). Reintentar es seguro por el
> `client_uuid`; las ediciones son `PUT` y borrar algo ya borrado cuenta como
> éxito. El resto de peticiones conserva los 45 s de `lib/api.ts`.
>
> Lo que aún no se ha enviado también se edita: `updateUnsent()` cambia el alta en la
> cola, y el servidor la recibe ya corregida.
>
> El envío es **un solo ciclo** por instancia del store (`flushStateOf()`): repite
> mientras entren registros nuevos, y si se hace un cambio sobre un alta que aún se
> está enviando (p. ej. "Finalizar" un sueño recién creado), el servidor la recibió
> sin ese cambio, así que `carryOverEditsMadeWhileSending()` lo convierte en un
> `PUT` sobre el registro ya creado en vez de perderlo; y `removeQueuedUpdate()`
> solo quita el cambio ya enviado (compara `queuedAt`), no uno más reciente. Lo que
> devuelve el servidor se pinta con `applySavedLog()`, que vuelve a poner encima lo que
> siga en la cola: si no, un registro borrado mientras se enviaba su edición reaparecía.
> Un cambio rechazado se deshace con `reloadAfterRejection()`, sin ETag (en el servidor
> no ha cambiado nada y un 304 lo dejaría en pantalla).

- Cada creación lleva un `client_uuid` generado en el móvil. Si el
  `POST` falla **sin respuesta** (`isNetworkError()`: sin red, caída,
  tiempo agotado - no un 422), el registro va a `babies.offlineQueue`
  (persistida en `localStorage`, `pequedex.offlineQueue`) y se añade a
  la línea temporal como entrada provisional (`pending` = su uuid, id
  negativo), con la etiqueta "Pendiente" en `EntryCard`. La vista
  avisa "guardado en el móvil" en vez de "guardado".
- `fetchTimeline()` vuelve a añadir los pendientes del bebé actual
  (`withPendingEntries()`) para que el sondeo de 15 s no los borre.
- Las altas y los cambios se pintan también en el día que se esté repasando
  (`dayTimeline`), no solo en la lista de hoy.
- **Contracciones**: mismo camino (`startContraction()`, `updateContraction()` y
  `deleteContraction()`), pero en su propia lista (`withPendingContractions()`), no en la
  línea temporal. La hora de inicio la pone el móvil en el toque, con el mismo reloj que
  pone el fin. Si la lista no se puede cargar, la pantalla lo avisa y deja cronometrar.
- Un **403 o 404 que no es JSON** no lo ha dado la API sino la plataforma, mientras el
  servicio no está disponible: el registro se conserva y se reenvía (`isRetryableError()`).
- **Con dos pestañas abiertas** las colas son las mismas: `lib/otherTabs.ts` escucha el
  evento `storage` y las vuelve a leer, o la última en guardar borraría lo de la otra. Si
  en la otra se cierra la sesión o entra otra cuenta, esta se recarga.
- La cola se envía en orden en cada sondeo, al volver la conexión
  (evento `online`) y al cargar el Dashboard. Se para en el primer
  fallo de red; un registro que el servidor rechaza (validación) se
  descarta y se avisa. El servidor reconoce un `client_uuid` repetido y
  devuelve el registro ya creado, así que un reintento tras un corte no
  duplica nada (ver `api/README.md`).
- **Las colas son de una cuenta** (`lib/queueOwner.ts`, clave
  `pequedex.queueOwner`). Esta cola, la de cambios (`offlineUpdates`) y la de
  `pendingWrites` se marcan con el id del usuario al iniciar sesión.
  - Si entra **otra cuenta**, se descartan antes de que nada las envíe. Antes
    se le mandaban como suyas, o se perdían con un 403.
  - **Cerrar sesión a propósito** las borra, para no dejar datos en un móvil
    compartido. Si hay algo sin enviar, el botón de salir avisa primero y
    solo el segundo toque, en los 6 segundos siguientes, cierra la sesión.
  - Si la sesión **caduca sola** (un 401) se conservan, y se envían cuando
    vuelve a entrar la misma persona.
  - Al cerrarla, `clearStoredToken()` cancela las peticiones en curso y
    `abortStuckFlush()` el envío de la cola, para que nada de una cuenta salga con la
    sesión de la siguiente. Un 401 solo cierra la sesión si es del token actual.
- Pendientes: borrar los quita de la cola; "Finalizar" (sueño en curso,
  toma de pecho) cambia el registro en la cola (`updateQueued()`);
  abrirlos para editar avisa de que hay que esperar al envío.
- "Finalizar" sobre un registro **ya guardado** (sueño en curso, toma de
  pecho) sí se encola: `babies.updateOrQueue()` guarda el `PUT` completo
  en `babies.offlineUpdates` (`pequedex.offlineUpdates`, un cambio por
  registro), lo aplica a la línea temporal (`withPendingUpdates()`, que
  también usan `fetchTimeline()` y `fetchDayTimeline()` para que el
  sondeo no lo deshaga) y `flushOfflineQueue()` lo envía después de las
  altas. Es idempotente (un `PUT`); si el servidor lo rechaza se
  descarta y se avisa.
- **Editar** un registro ya guardado desde su formulario (toma, sueño, pañal,
  temperatura) también es local primero (`updateFeed()`, `updateSleep()`,
  `updateDiaperChange()` y `updateTemperature()` pasan por `updateOrQueue()`): la
  entrada sale editada al instante, también en las listas planas de pañales y
  temperaturas (`withPendingChanges()`, que además impide que un refresco del
  servidor deshaga una edición todavía por enviar), y el cambio se envía por
  detrás. Antes esperaban a la red hasta 7 s y, sin conexión, fallaban con "hace
  falta conexión". Si el servidor rechaza un cambio (p. ej. fin anterior al
  inicio) llega al formulario como siempre dentro del margen de `SYNC_GRACE_MS`.
- Borrar un registro **ya guardado** (toma, sueño, pañal, temperatura):
  `deleteFeed()` & co. mantienen el borrado optimista y lo dejan siempre en
  `offlineUpdates` con `action: 'delete'` (`queueDelete()`, vía
  `deleteLocalFirst()`; sustituye cualquier cambio pendiente de ese
  registro); si el servidor lo rechaza de verdad, se restaura lo que se veía y
  se relanza el error. `withPendingUpdates()` y `withoutPendingDeletes()` impiden
  que el sondeo lo resucite; al enviarlo, un 404 cuenta como hecho.
- **Opciones de la cuenta, ajustes del bebé, vitamina D y ediciones de
  crecimiento, vacunas y revisiones** también son locales primero, con una cola
  aparte más simple (`lib/pendingWrites.ts` y `stores/pendingWrites.ts`, en
  `pequedex.pendingWrites`): ninguna crea nada, así que no hace falta
  identificador para no duplicar. Cada cambio lleva una `key`
  (`user:/user/alerts`, `baby:1`, `vitd-dose:1:2026-11-02`, `growth:12`,
  `vacc:7`, `checkup:3`); un cambio sustituye a los anteriores de su `key` si cambia
  todos sus campos, y si no se envían los dos, en orden. El store que lo cambia
  lo aplica en pantalla al instante (`savePreference()` en `auth`,
  `commitWrite()` en `babies`) y `commit()` lo envía esperando `COMMIT_GRACE_MS`
  (1,5 s): si el servidor contesta en ese margen, un rechazo llega al
  formulario y el cambio se deshace; si no, queda pendiente y sube solo. Tras
  cada lectura del servidor (`fetchCurrentUser()`, `fetchCurrent()`, el
  arranque, crecimiento, vitamina D y vacunas) se vuelve a poner encima lo
  pendiente (`reapplyPending()` y `reapplyPendingWrites()`), para que un valor
  viejo del servidor no lo pise. La cola no importa `lib/api`: recibe el
  transporte (`apiClient`) de quien la usa, porque `lib/api` importa los
  stores. `App.vue` la envía junto a la otra y cuenta sus pendientes en el
  aviso; lo que el servidor rechaza por detrás avisa y vuelve a leer lo
  guardado.
- Lo que sigue necesitando conexión es **crear** una medida, vacuna o revisión
  nuevas, los hitos con foto, borrar todas las contracciones y cambiar nombre, email,
  contraseña o foto (`saveErrorMessage()` lo dice claro). Un aviso arriba del
  Dashboard muestra "Sin conexión" y cuántos cambios quedan por enviar.

### Sincronización en segundo plano y calentamiento de la API

`lib/backgroundSync.ts`, arrancada desde `App.vue` (con sesión iniciada), envía lo
pendiente desde **cualquier pantalla**, no solo desde el Dashboard. Se midió con
`e2e/reconnect.spec.ts` (red colgada que vuelve en silencio, como una wifi sin
internet, que no dispara el evento `online`): lo pendiente tardaba **22,4 s** en
enviarse tras volver la red (el envío colgado esperaba sus 20 s y luego el sondeo de
15 s) y ahora **2,9 s**.

- **Reintentos cortos:** 2, 3 y luego cada 5 s mientras haya algo pendiente
  (`RETRY_DELAYS_MS`), en vez de esperar al sondeo de 15 s.
- **Sonda previa:** antes de enviar se pide `/up` (3 s de límite, `no-cors`, sin
  petición previa de CORS); con la API dormida o la red muerta no se lanza un envío
  que se cuelga 20 s.
- **Corte de lo colgado:** si el servidor ya contesta y hay un envío sin respuesta
  de hace más de 5 s (`STUCK_AFTER_MS`), se corta (`babies.abortStuckFlush()`, con
  una `AbortController` por ciclo) y se reenvía. Un envío cortado conserva su
  registro en la cola: no cuenta como rechazo. Es seguro por el `client_uuid` y por
  ser `PUT`.
- **Reintento inmediato** al volver la conexión o la app (`online`, `focus`,
  `pageshow`, volver a primer plano).
- **Calentamiento:** al abrir la app se lanza un `/up` sin esperar la respuesta
  (`warmUpApi()`), y de nuevo al volver tras más de 5 minutos oculta, porque Render
  duerme la API tras ~15 min sin tráfico y tarda hasta ~50 s en arrancar. No hay
  keepalive: los pings desde GitHub Actions ya se probaron y no funcionan, y un
  servicio despierto 24 h gasta casi toda la cuota gratuita de horas.

## Pruebas de principio a fin (Playwright)

`npm run e2e` levanta el **build real** de la app (`vite preview`, puerto
4173) y el **API real** de Laravel (`artisan serve`, puerto 8765) con una
SQLite desechable, y lo recorre con el Chrome ya instalado
(`channel: 'chrome'`, sin descargar otro navegador). Los tests de Vitest no
ejercitan el conjunto, y fallos como "abrir la app sin conexión cierra la
sesión" solo se ven así. `e2e/smoke.spec.ts`:

- el Dashboard carga con **una sola** petición `/bootstrap` (y ninguna de
  las sueltas de antes);
- con el API devolviendo 503 al abrir, **no se pierde la sesión**;
- con el API caído en la visita siguiente, se pinta la **última foto
  guardada** con su aviso, no la pantalla de error;
- **finalizar un sueño sin conexión** se encola y se envía al volver la red;
- **borrar una entrada sin conexión** se encola y se aplica al volver;
- **los atajos del icono** (`?atajo=toma|sueno|panal`) abren su formulario, dejan la
  URL limpia, y un valor desconocido se ignora (4 pruebas).

Además, 33 pruebas en total: `offline-shell.spec.ts` (la app abre sin conexión una
vez visitada), `offline-slow.spec.ts` (red colgada y API lenta), `reconnect.spec.ts`
(tiempo hasta sincronizar tras volver la red, con presupuesto de 12 s),
`invite.spec.ts` (el enlace de invitación, con cuenta y sin ella), `theme.spec.ts`
(el tema elegido, desde el primer pintado), `narrow-screen.spec.ts` (nada se corta ni
se sale a 320 px) y `accessibility.spec.ts` (axe en los dos temas, con datos reales:
las pantallas, las de antes de entrar y las hojas abiertas).

La configuración usa un solo proceso; en local se puede acelerar con
`npx playwright test --workers=2`. Los puertos son fijos: no lances dos ejecuciones a
la vez.

`e2e/offline-slow.spec.ts` (la red que NO falla al instante): con la conexión
**colgada**, "Finalizar" hace desaparecer el botón y muestra "pendiente de enviar"
en menos de 3 s, y se sincroniza al volver; con la **API lenta** (6 s), responde
igual de rápido y se guarda una sola vez, sin duplicados.

Cada test crea su usuario y bebé por la API e inyecta la sesión en el
navegador (más rápido y estable que pasar por los formularios).

**Seguridad:** el API arranca con `DB_CONNECTION=sqlite` y su propia base en
`api/database/e2e.sqlite`, y el `migrate:fresh` lleva `--database=sqlite`
explícito: aunque `api/.env` apunte a Neon, nunca toca otra base de datos.
Las constantes están en `e2e/constants.ts` y no en la configuración porque
`playwright.config.ts` se vuelve a cargar en cada proceso de test (vaciaba
la base de datos tras migrarla). En CI es el trabajo `e2e` y **bloquea el
despliegue**: si falla (modo sin conexión, cola de sincronización, flujos
principales), ni el API ni la web se publican. Lo aprobó un historial de
12 ejecuciones seguidas en verde.

## Arranque rápido: una petición y la última foto guardada

**Lo que no se ve al abrir no se monta ni se descarga con lo demás:**

- `BottomSheet.vue` monta su contenido la primera vez que se abre, y luego lo
  conserva. Las hojas del Dashboard estaban montadas desde el arranque: 1.095
  elementos frente a 242. En Chrome con la CPU a un cuarto, el trabajo de cada
  apertura (script, estilos y maquetación) bajó de ~390 a ~246 ms.
- El inglés y `AccountSheet.vue` van en ficheros aparte. La hoja se descarga en el
  primer momento libre (`lib/whenIdle.ts`) o al tocar el avatar. Y los indicadores
  de `define` en `vite.config.ts` quitan lo que no se usa de Vue y vue-i18n. El
  fichero principal pasó de 137,9 a 117 kB comprimidos. Solo cuenta en la primera
  visita y en cada versión nueva: con la app ya guardada, el arranque medido es el
  mismo.

Medido en producción (Render + Neon, planes gratuitos): el API
dormido tarda ~12 s en contestar la primera petición, y cada petición
normal costaba 1,6-3 s por su propia conexión a la base de datos. Dos
cosas lo esconden:

- **`babies.fetchBootstrap()`** → `GET /babies/{id}/bootstrap`: una sola
  petición con todo lo del Dashboard (línea temporal, predicciones,
  hitos, medidas, temperaturas, pañales recientes, vitamina D y, si
  están activadas, vacunas). Cada sección es el cuerpo de su endpoint
  individual, así que se aplica con la misma lógica que las `fetchX()`
  de siempre (incluidos los pendientes sin conexión). Si el backend
  responde 404 (el frontend se despliega antes), cae a
  `fetchBootstrapSeparately()`.
- **Foto guardada** (`lib/snapshot.ts` + `lib/snapshotSync.ts`): el
  estado del bebé actual y el usuario se guardan en `localStorage`
  (`pequedex.snapshot`, con debounce de 1,5 s) y se aplican al crear los
  stores (`hydratedFromSnapshot: true`), así que el Dashboard se pinta al
  instante con un aviso "Mostrando lo último guardado; actualizando…" y
  se refresca por detrás. Va ligada al final del token de la sesión, es
  de una versión (`v`), caduca a los 7 días, se borra en `clearSession()`
  y no se renueva mientras lo que se ve sigue siendo la foto vieja.
  Si el refresco falla y hay foto, se queda la foto (no la pantalla de
  error).
- **Arranque en paralelo y condicional**: `babies.startEarlyBootstrap()`
  lanza `/bootstrap` a la vez que `/babies`, con el bebé de la foto
  guardada o el último activo (`getStoredActiveBabyId()`); `fetchBootstrap(early)`
  usa esa respuesta solo si el bebé coincide y, si falló o no coincide,
  vuelve a pedir. No se lanza con registros pendientes sin conexión (esos se
  envían antes). `requestBootstrap()` envía `If-None-Match` con
  `bootstrapEtag` (que va en la foto guardada): un `304` significa que la foto
  ya es lo último y no hay nada que aplicar.
- **Sondeo condicional**: `fetchTimeline()` envía `If-None-Match` con el
  ETag de la última respuesta (`timelineEtag`, que también llega en
  `timeline_etag` del bootstrap) y trata el `304` como "sin cambios"
  (no reasigna la lista). `syncTimeline()` fuerza la lista completa cada
  `FULL_REFRESH_EVERY` = 10 sondeos y `onOnline()` siempre. El API
  expone `ETag` en CORS (`config/cors.php`); si no llegara, simplemente
  no hay condicional.
- `auth.fetchCurrentUser()` ya no cierra la sesión ante un fallo de red
  o un 500 (solo un 401, vía el interceptor): antes, abrir la app sin
  conexión desconectaba al usuario.

## Pantallas que no cargan

Todas las rutas salvo el Dashboard se cargan bajo demanda
(`() => import(...)` en `router/index.ts`). Si ese fichero no se puede
descargar (justo tras un despliegue, mala conexión), vue-router cancela
la navegación sin avisar y el enlace parece no hacer nada hasta
recargar - visto en vivo con "Vacunas y revisiones". `router.onError`
lo detecta (`shouldReloadAfterChunkError()`) y hace una navegación
normal del navegador a la pantalla de destino, como mucho una vez por
destino y minuto (marca en `sessionStorage`) para no entrar en bucle.

## Transiciones entre rutas

`App.vue` **no** envuelve `<RouterView>` en un `<Transition>`, a propósito.
Antes había uno global (primero con `mode="out-in"`, que llegó a dejar la
pantalla en blanco, y después sin él), y se comprobó en producción que la
vista antigua **nunca se desmontaba**: tras seis navegaciones había cuatro
`<main>` en el DOM, con los temporizadores de sondeo de Dashboard y
Contracciones siguiendo vivos y un segundo `<main>` que un lector de
pantalla anuncia como otra página. Sin el `<Transition>`, Vue desmonta la
vista anterior en el acto (una sola `<main>` tras cualquier número de
cambios de ruta).

La transición entre pantallas la hace el navegador con la API View
Transitions (`lib/viewTransition.ts`, instalada en el router):
`document.startViewTransition` captura la pantalla que sale, Vue cambia la
vista (desmontando la anterior en el acto) y el navegador funde la captura
con la nueva (`::view-transition-*` en `assets/base.css`; la cabecera lleva
su propio `view-transition-name` para quedarse quieta). No hay transición en
la primera carga, si solo cambia la query (atajos `?atajo=`), con
`prefers-reduced-motion` ni sin la API; ahí queda el fundido CSS de siempre
(`route-enter` sobre `main`) o ninguno. Una navegación cancelada libera la
transición en `afterEach`, para que el navegador no se quede con la
pantalla congelada. **No reintroducir un `<Transition>` en el
`<RouterView>`** sin comprobar, con navegaciones reales del router, que el
número de `<main>` en el DOM no crece.

## Service worker: abrir la app sin conexión

`sw/sw.template.js` es la plantilla del service worker; el plugin
`vite.sw.ts` la convierte en `dist/sw.js` en cada build, inyectándole la lista
de ficheros de la app (index, JS/CSS con hash, iconos, manifiesto; unos 35
ficheros, ~0,75 MB) y una **versión derivada del contenido de todos ellos**:
cambia exactamente cuando cambia algo de la app. Solo se registra en el build de
producción (`lib/serviceWorker.ts`); en desarrollo no, para no pelearse con la
caché.

Qué hace y, sobre todo, qué **no** hace:

- Al instalarse guarda la app (con `cache: 'reload'`, que salta la caché HTTP de
  10 minutos de GitHub Pages: un `index.html` viejo apuntaría a ficheros ya
  borrados). Todo o nada: si falla un solo fichero, la instalación falla y se
  queda la versión anterior.
- Cualquier pantalla de la app se abre con el `index.html` guardado (las
  navegaciones sin extensión; un enlace directo a un `.js` no devuelve el
  index). Los datos siguen su camino de siempre: sin conexión los cubren la
  foto guardada y la cola de registros.
- **No toca el API, las escrituras, los audios ni las peticiones por rangos**.
  La fuente va entre los ficheros de la app y se guarda con ellos; al activarse
  borra la caché de fuentes de Google de versiones anteriores.
- **Las versiones nuevas no se activan solas.** Quedan esperando y la app
  muestra "Hay una versión nueva — Actualizar" (`UpdateBanner.vue`); al pulsar,
  el service worker nuevo toma el control y la página se recarga. Así nunca se
  mezclan ficheros de dos versiones, ni se recarga la app mientras alguien
  registra algo. Al volver a la app se pregunta por versiones nuevas (como mucho
  cada 30 min).
- La coincidencia con la caché **ignora `Vary`** (`ignoreVary`): un servidor que
  responde `Vary: Origin` (como `vite preview`) hacía que un mismo JS se
  encontrase o no según la petición llevase `Origin`; lo cazó el e2e, que fallaba
  en 2 de cada 12 ejecuciones.

Pruebas: `src/lib/__tests__/serviceWorkerScript.spec.ts` carga la plantilla real
en un entorno simulado; `e2e/offline-shell.spec.ts` visita la app con el
service worker permitido, pone el navegador **sin conexión**, recarga y abre un
enlace directo (el resto de e2e lo bloquean, ver `playwright.config.ts`).

**Quitarlo de golpe**, si algún día hiciera falta: desplegar un `sw.js` que haga
`self.registration.unregister()` y borre las cachés `pequedex-*`; los navegadores
lo cogen en su siguiente comprobación.

## Seguridad, accesibilidad y datos de la cuenta

- **Content-Security-Policy**: GitHub Pages no deja fijar cabeceras HTTP, así
  que la política va como `<meta>` que añade un plugin de Vite **solo al
  build** (`vite.config.ts`; en desarrollo bloquearía los scripts del HMR).
  Scripts solo del propio origen más el hash de los dos scripts en línea de
  `index.html` (el tema y la ruta de `404.html`); `connect-src` solo al propio origen y al API (el origen de
  `VITE_API_URL` en el momento del build: sin esa variable el build apunta a
  `localhost` y bloquearía el API real); imágenes de cualquier `https`
  (fotos de hitos con URL temporal de R2), `data:` y `blob:`; fuentes y estilos solo del propio origen (la app no
  carga nada de terceros). El test
  e2e de navegación falla ante cualquier violación del CSP.
- **Errores del frontend a Sentry** (`lib/errorReporting.ts`): se activa solo
  si el build lleva `VITE_SENTRY_DSN` (variable del repositorio en GitHub, no
  secreta: el DSN es público por diseño; la CI la pasa al build junto con
  `VITE_APP_RELEASE`, el commit). El SDK se descarga con `import()` después de
  montar la app. Privacidad: `dataCollection` desactivado (sin usuario,
  cookies, cabeceras ni parámetros de URL), sin avisos de clic ni de consola,
  sin trazas ni sesiones grabadas, y un `beforeSend` que descarta los fallos de
  red de cada día (sin conexión, tiempo agotado, API dormida). Para activarlo:
  crear un proyecto de Sentry (tipo Vue), copiar su DSN en la variable
  `VITE_SENTRY_DSN` del repositorio y desplegar; el CSP añade solo el servidor
  de ingesta de ese DSN.
- **Confirmación de email** (`/verify-email`, `EmailVerificationBanner.vue`): la
  página reenvía al API los parámetros firmados del enlace del correo y funciona
  con o sin sesión. El aviso de "confirma tu email" solo sale si el API exige la
  verificación (`email_verification_required`), hoy apagada.
- **Idioma de los errores del API**: el cliente (`lib/api.ts`) manda
  `Accept-Language` con el idioma de la app, así que la validación sale en ese
  idioma (antes siempre en español). Es una cabecera "segura" de CORS, no
  añade preflight.
- **Accesibilidad**: las hojas inferiores cerradas son `inert` (antes seguían
  montadas como diálogos sin nombre y con campos enfocables con Tab); las
  columnas de la rueda de fecha/hora (`WheelColumn.vue`) se enfocan con Tab y
  se manejan con flechas, Re Pág/Av Pág, Inicio y Fin; el botón de rotura de
  bolsa de Contracciones tiene nombre; el Dashboard tiene un `h1` solo para
  lectores de pantalla. Al cambiar de pantalla cambia el título de la pestaña y
  el foco pasa al `h1` (`lib/focusContent.ts`); hay un enlace para saltar al
  contenido. Las opciones excluyentes son grupos de radio de verdad
  (`ChipRadioGroup.vue`: una parada de Tab y flechas), igual que el mapa de
  actividad. Comprobado con axe-core en la CI, en los dos temas y con datos
  reales, en todas las pantallas y hojas.
- **Sesiones abiertas** (Tu cuenta, `SessionsSection.vue`): desde qué dispositivo
  (`lib/deviceName.ts`, "Chrome · Android") y cuándo se usó cada una; se puede
  cerrar una o todas las demás. Se piden al desplegar la lista.
- **Tus datos** (Tu cuenta, abajo): primero "Descargar copia", que baja un
  JSON con todo y pasa a "Copia descargada"; debajo, "Eliminar mi cuenta"
  plegado en una fila con un resumen de una línea. Al abrirlo explica en
  tres puntos qué se borra y qué no, ofrece "Descargar una copia antes" si
  aún no se ha bajado y solo entonces pide la contraseña. Al volver a abrir
  la hoja se pliega y se vacía la contraseña. Detalle en `api/README.md`.

## Vacunas y revisiones (`/vacunas`)

Una cartilla digital por bebé: qué vacunas se han puesto y cuándo, y las
revisiones con el pediatra. Se activa en los ajustes del bebé (tarjeta
principal → ajustes, debajo de la vitamina D) junto con la **comunidad
autónoma**, que decide la plantilla de vacunas.

- **Plantillas en el backend** (ver `api/README.md`): el calendario
  común del Consejo Interterritorial 2026 como base y un fichero por
  comunidad (las 17 + Ceuta y Melilla) con sus diferencias, cada uno
  con su fuente. Sin comunidad indicada se usa el común, y la pantalla
  invita a elegirla. Siempre se muestra que los calendarios se
  recopilaron en 2026 y pueden cambiar (`vaccinations.compiledNote`).
  Pendientes de revisar: Aragón, Asturias, Murcia, Navarra, Ceuta y
  Melilla, que solo aplican el cambio de meningococo. Al activar se
  genera la lista con las fechas previstas desde la fecha de
  nacimiento; al cambiar de comunidad se rehacen las de plantilla
  todavía sin poner.
- **`VaccinationsView.vue`**: vacunas agrupadas por edad del calendario
  ("2 meses", "3-4 años"...), cada una con su estado (puesta con fecha,
  prevista, "según el caso" para las opcionales: hepatitis B al nacer,
  VRS y gripe). Tocar una abre una hoja para marcarla como puesta (hoy
  por defecto), cambiar la fecha prevista, añadir una nota (lote,
  reacción...) o borrarla; también se pueden añadir vacunas propias.
- **Revisiones a mano**: sin plantilla, porque cada comunidad tiene su
  propio programa y la fecha real la da el centro de salud. Fecha,
  hora, motivo y nota. Los campos de fecha y hora son nativos y van
  apilados a todo el ancho (la rueda `DateTimeWheel` no llega al
  futuro).
- **Dashboard** (`VaccinationsLinkCard.vue`): enlace a la cartilla con
  "N de M vacunas puestas". Si hay una vacuna atrasada o prevista en los
  próximos 7 días, o una revisión en ese plazo (`nextUpcoming()` en
  `lib/vaccinations.ts`), la tarjeta sube arriba, se tiñe de "warning"
  y dice cuál y cuándo.
- **Estadísticas y PDF**: bloque con vacunas puestas, las que tienen la
  fecha prevista ya pasada, la próxima vacuna y la próxima revisión; el
  PDF lista además las próximas (hasta 5) y las ya puestas.

## Avisos suaves

`DailyAlertsCard.vue` + `lib/dailyAlerts.ts` - avisos en el Dashboard
que nunca diagnostican: solo señalan algo que conviene mirar y acaban
en "si te preocupa, consulta con tu pediatra". Mismo color "warning"
que el recordatorio de vitamina D, no el rojo de error. Dos, con
umbrales conservadores:

- **Varios días sin caca**: 3 días o más desde el último pañal sucio o
  "ambos". Solo si se ha registrado algún pañal en las últimas 48 h (si
  no, saltaría a quien simplemente no apunta); sin ninguna caca en los
  7 días que se piden, dice "al menos N días". El texto aclara que con
  lactancia materna puede ser normal.
- **Pocos pañales con pis hoy**: menos de 4 a partir de las 18:00, solo
  con bebés de 5 días o más y si los 3 días anteriores se registraban
  de media al menos 4 pañales al día (señal de que se apuntan todos).

Los datos salen de `babies.recentDiaperChanges` (`GET
/diaper-changes?since=`, los últimos 7 días; `timeline` solo trae las
50 entradas más recientes) mezclado con los pañales de `timeline`, que
son los más frescos gracias al sondeo de 15 s. Cada aviso se puede
**ocultar hasta el día siguiente** (localStorage, por bebé y día; si
no hay almacenamiento, solo hasta recargar), y todos se apagan con el
interruptor "Avisos" de "Tu cuenta" (`alerts_enabled`, activado por
defecto).

## Temperatura

Un tipo de registro más, para cuando el bebé está malito. **"+
Temperatura"** es una categoría de la barra de accesos (`'temperature'`
en `lib/category.ts`), pero **no** está en `ALL_CATEGORIES` (las
visibles por defecto): se activa a mano en "Tu cuenta → Barra de
accesos". Con las 6 categorías a la vez, `ActionBar.vue` usa una
rejilla de 6 columnas con el texto algo más pequeño.

- **Formulario** (hoja en `DashboardView.vue`): grados con un decimal y
  un stepper de ±0,1 °C limitado a 34-43 (lo mismo que valida el
  backend), dónde se tomó (axila/recto/oído/frente, opcional) y cuándo.
  El lugar llega preseleccionado al crear con el de "Tu cuenta → Lugar
  de toma de temperatura por defecto" (`default_temperature_method`),
  mismo patrón que la talla de pañal por defecto; al editar siempre
  muestra el de la propia medición.
- **Línea temporal**: `type: 'temperature'` en `TimelineEntry`, con su
  color (`--temperature`, tema claro y oscuro) e icono de termómetro.
  Se abre para editar y se borra con swipe como el resto. Mismo formato
  de dos alturas que los demás eventos: arriba la temperatura y, si se
  indicó, dónde se tomó entre paréntesis ("38,2 °C (Axila)"); debajo el
  nivel ("Baja" < 36, "Normal" 36-37,4, "Algo alta" 37,5-37,9, "Alta"
  ≥ 38 - `temperatureLevel()` en `lib/timelineEntry.ts`, la misma
  escala sea cual sea el método) con un indicador de 4 segmentos
  coloreado (prop `gauge` de `EntryCard.vue`), y la hora a la derecha.
  En la barra de accesos usa el rótulo corto "+ Temp." para no saltar
  de línea con 6 accesos. No pinta nada en "Ritmo" (`DailyRhythm.vue`
  la ignora).
- **Tarjeta "últimas 48 h"** (`TemperatureCard.vue`): solo aparece si
  hay alguna medición en las últimas 48 h, aunque el acceso esté
  desactivado. Última medición, máxima y una minigráfica de las 48 h
  completas con la línea de 38 °C discontinua. Se alimenta de
  `babies.temperatures` (todas las del bebé) en vez de `timeline`,
  que solo trae las 50 entradas más recientes de todo. En **menores de
  3 meses** (`isUnderThreeMonths()` en `lib/temperature.ts`) con alguna
  medición de 38 °C o más muestra un aviso fijo: consultar con el
  pediatra o urgencias, la indicación estándar a esa edad.
- **Estadísticas**: bloque "Temperatura" (mediciones, de 38 °C o más,
  máxima y última, sobre el periodo elegido) solo si el bebé tiene
  alguna medición; también en el PDF. Debajo, `TemperaturePeriodChart.vue`
  dibuja todas las mediciones del periodo (eje X desde el inicio del
  periodo, o la primera medición con "Todo", hasta ahora), cada punto
  en el color de su nivel (`TEMPERATURE_LEVELS`) y la línea de 38 °C.
  Viajan al PDF como `temperature.readings` (como mucho las 200 más
  recientes, `MAX_TEMPERATURE_READINGS`) y `temperature.from`; el PDF
  las dibuja como SVG (`StatsExportController::temperatureChartDataUri()`).

## Recordatorio de vitamina D

`VitaminDReminderCard.vue` + `composables/useVitaminDReminder.ts` - un
aviso diario en el Dashboard para no olvidar la dosis que el pediatra
indica dar hasta el año, por bebé (no un ajuste del usuario, como los
toggles de perfil - cada bebé puede tener su propia pauta). El
composable deriva un `cardState: 'pending' | 'confirmed' | 'hidden'`
puro a partir de `babies.vitaminDSchedule`/`vitaminDRecentDoses`, sin
tocar el DOM, para poder testearlo sin montar el componente:
`hidden` si el ajuste está desactivado o el día que se mira cae fuera de
`[start_date, end_date]` (al llegar `end_date` se oculta sola, sin
aviso previo - el resultado final queda en Estadísticas); si no,
`pending` u `confirmed` según si ya hay una dosis de ese día con
`given:true`. `markedNotGiven` distingue un día marcado "No dada" de uno
sin marcar (otro texto). `dayBeforeAlsoMissing` refuerza el mensaje solo
cuando la pauta ya estaba corriendo el día anterior también (una pauta
activada ese mismo día no tiene "día anterior" que haya podido fallar).

**Sigue al día abierto en "Ritmo".** El Dashboard pasa `:day="rhythmDate"`
a la tarjeta y el composable recibe ese día (sin él, hoy): al ir a un día
anterior con las flechas de "Ritmo", la tarjeta dice si se dio la vitamina
ESE día ("Sin marcar la dosis de vitamina D del mar 10 nov." / "Vitamina D
del lun 9 nov, dada.") y "Dar"/"Deshacer" marcan ese día, no hoy (la API ya
admite cualquier día desde el inicio de la pauta). Antes miraba siempre hoy,
aunque el resto de la pantalla estuviera en otro día. Las dosis de los
últimos 14 días llegan con la pauta (`vitaminDRecentDoses`); para un día
más antiguo (`needsFullVitaminDHistory`: antes de hoy-12, porque la
tarjeta también mira el día anterior y la ventana del servidor cuenta en
UTC) hace falta el historial completo, que el Dashboard pide
(`fetchAllVitaminDDoses()`) una vez por bebé si el día está dentro de la
pauta. El store guarda de qué bebé es (`vitaminDAllDosesFor`), lo vacía al
cambiar de bebé y descarta la respuesta si llega tarde; el composable solo
lo lee si es del bebé actual. Mientras no llega (o si falla) la tarjeta se
oculta en vez de decir "sin marcar" en falso. Una escritura pendiente de
otro bebé ya no se pinta en el actual.

Color de alerta: token nuevo `--warning` (`web/src/assets/base.css`,
mismo patrón claro/oscuro que `--danger`) en vez de reutilizar
`--danger` - `--danger` ya está cargado como "algo ha ido mal/acción
destructiva" (botones de borrar), y un recordatorio de cuidado
pendiente no debería leerse como un error. El estado `pending` entra
con la transición `confirm-warn` ya existente (el mismo "shake" sutil
que usan los paneles de confirmación de borrado) cuando además
`dayBeforeAlsoMissing` es verdadero - un pequeño énfasis extra para el
caso que de verdad importa recordar.

La activación vive en la hoja de "Ajustes del bebé" (`DashboardView.vue`),
como una sección más dentro del MISMO `<form>` que ya edita sexo/fecha
de nacimiento - un único "Guardar" para todo el formulario, no un
segundo formulario/botón aparte: dos "Guardar" en la misma hoja
confundía sobre qué guardaba cada uno. `onSaveBabySettings()` solo
manda el `PUT /vitamin-d-schedule` si `vitaminDEnabled` está activo o
ya existía una pauta - guardar el formulario sin haber tocado nunca el
interruptor no crea una fila de pauta desactivada en la base de datos
(que haría que Estadísticas mostrase la sección "Vitamina D" sin que
el cuidador la hubiera activado nunca, ya que ese chequeo mira si
existe la fila, no si `enabled` es `true`). Al activar por primera
vez, `start_date`/`end_date` se precargan a hoy/+1 año (la pauta
estándar), editables antes de guardar.

El historial/editor retroactivo de los últimos días vive en su propia
hoja aparte (`vitaminDHistory` en el `Sheet` de `DashboardView.vue`),
abierta con un enlace "Ver historial" desde la propia tarjeta - no
dentro de "Ajustes del bebé". Mezclarlo ahí llevaba a un fallo de flujo
real: cambiar la fecha de inicio y, sin pulsar "Guardar" todavía,
intentar marcar un día anterior a la fecha vieja (la que el backend
seguía teniendo) disparaba un error de validación confuso. Al separar
ambas hojas, el guardado de fechas pasa a ser un paso obligatorio
antes de poder tocar el historial. `vitaminDRecentDosesByDate`
(computed en `DashboardView.vue`) corta la lista en `babies
.vitaminDSchedule.start_date` (máximo 14 días, menos si la pauta es
más reciente) en vez de mostrar siempre una ventana fija que incluía
días de antes de que la pauta existiera (y que además fallarían al
intentar marcarlos). Un día sin registro se pinta como "No dada" por
defecto (`day.given !== true`, no `=== false`) - coincide con cómo ya
lo cuenta `summarizeVitaminDStats()`, que solo suma registros
explícitos `given:true`, así que un día sin marcar ya es "no dada" a
efectos de la estadística aunque nadie lo haya tocado nunca. El
marcado de cada día es un simple `PUT /babies/{baby}/vitamin-d-doses`
por fecha (upsert, no un recurso con id propio - la clave natural es
`baby_id`+`date`), reutilizando `upsertByDate()` ya existente en
`stores/babies.ts` para mantener `vitaminDRecentDoses`/
`vitaminDAllDoses` ordenados sin refetch.

## Estadísticas (`/estadisticas`)

Primera fase de una sección de analítica más amplia - "horarios
normativos" y el export a PDF, las dos cosas que quedaban pendientes,
ya están (ver más abajo). `StatsView.vue`
+ `lib/stats.ts` (funciones puras, testeadas sin tocar Pinia - mismo
criterio que `lib/sleepHistory.ts`/`lib/contractionStats.ts`), accesible
desde una `StatsLinkCard.vue` en el dashboard (mismo patrón que
`SoundsLinkCard.vue`), solo una vez el bebé ha nacido.

Todo el cálculo vive en el frontend, no en un endpoint nuevo - los tres
endpoints que ya existían (`GET /babies/{id}/sleeps`, `/feeds`,
`/diaper-changes`) ya devolvían el historial completo sin filtrar
(confirmado leyendo los controladores antes de escribir nada), así que
`babies.fetchStatsData()` (nuevo, en `stores/babies.ts`) solo necesitó
traer los tres en paralelo a tres arrays dedicados (`statsSleeps`/
`statsFeeds`/`statsDiaperChanges`) - separados de `timeline`/
`dayTimeline` para no interferir con lo que ya leen esos.
Agregar por franja horaria en el propio backend habría exigido que
Laravel supiera la zona horaria real de quien mira la app, algo que no
puede saber - el mismo motivo por el que `WeeklySleep.vue`/
`DailyRhythm.vue` ya calculan sus propios totales en el navegador en vez
de pedírselos a la API.

Cuatro franjas horarias fijas en `lib/stats.ts` (Madrugada 00-06, Mañana
06-12, Tarde 12-18, Noche 18-24), bucketing por la hora LOCAL de inicio
de cada evento (`Date#getHours()`) - no un reparto proporcional
minuto a minuto entre franjas como ya hace `summarizeSleepByDay()` entre
días; "a qué hora suele empezar" es la lectura que de verdad importa
para "franja más habitual" sin esa complejidad de más. Con menos de 3
entradas (`MIN_SAMPLE_SIZE`, mismo umbral que
`SleepPatternPredictor`/`FeedPatternPredictor` en el backend) cada
sección muestra "datos insuficientes" en vez de una media/reparto que
diría más de lo que los datos realmente sostienen.

`HourBucketChart.vue` es el único componente de gráfico nuevo - reutiliza
la misma animación "crecer desde el suelo al montar" que ya usaba
`WeeklySleep.vue` para sus barras semanales, generalizada a 4 barras en
vez de 7 y a un valor+formateador genéricos (minutos para sueño, conteo
para tomas/pañales) en vez de horas fijas. Usa `categorySolidBg` (de
`lib/category.ts`) para el color de cada barra, no una clase Tailwind
interpolada (`` `bg-${category}` ``) - el propio comentario de
`category.ts` ya advierte que el escaneador de Tailwind no detecta
nombres de clase construidos en tiempo de ejecución, solo los que
aparecen escritos literalmente en el código.

**Bloque de Crecimiento** - peso/talla/perímetro craneal, cada uno
independiente (se registran por separado en "+ Medida") con su propio
gráfico de línea, último valor, percentil y lo ganado desde el primer
registro. Reutiliza `babies.growthMeasurements` (ya existente,
`fetchGrowthMeasurements()`) en vez de los arrays `statsX` nuevos - el
endpoint de crecimiento ya traía el historial completo con percentiles
OMS ya calculados por medición (`GrowthMeasurementController`), nada
que añadir ahí. Sin el umbral `MIN_SAMPLE_SIZE` de las otras tres
secciones: el crecimiento se mide pocas veces por naturaleza (un
chequeo semanal/mensual, no varias veces al día), así que una sola
medición ya merece mostrarse - solo "lo ganado" (`gained` en
`GrowthMetricStat`) necesita dos para existir, no `count` en general.

`GrowthLineChart.vue` dibuja un SVG a mano (sin librería de gráficos -
el proyecto no usaba ninguna, y añadir una para un único uso no
compensaba): el eje X escala por la fecha real de cada medición, no
por su índice en la lista, para que dos mediciones separadas por
semanas no queden pegadas como si hubiera pasado un solo día entre
ellas - ver `xPositions` en el propio componente. Una sola medición
dibuja un punto centrado en vez de una línea (no hay "proporción"
posible con un único dato); todas las lecturas idénticas (una línea
perfectamente plana) usan un rango de valor falso de ±1 en vez de
dividir por cero al escalar el eje Y.

**Intervalos y promedios diarios** - `averageWakeWindowMinutes` (sueño) y
`averageGapMinutes` (tomas) reimplementan el mismo cálculo que
`SleepPatternPredictor.php`/`FeedPatternPredictor.php` ya hacían en el
backend (mismos umbrales `MAX_WAKE_WINDOW_HOURS`/`MAX_GAP_HOURS` para
descartar un hueco tan largo que es casi seguro un tramo nocturno, no
un patrón real), no una llamada a esos endpoints de predicción - esos
miran solo las últimas 20 entradas (pensados para "cuándo va a ser la
próxima"), mientras que esta pantalla ya trabaja sobre el historial
completo para todo lo demás, y mezclar ambas ventanas de muestra habría
sido inconsistente. `averagePerDay()` (tomas/pañales al día de media)
no estaba pedido explícitamente - sale gratis de los mismos datos ya
cargados, por día de calendario sobre el rango real que cubren (no
una ventana de 24h fija).

**Periodo** - un selector "7 días / 30 días / Todo" (`SegmentedControl`,
por defecto 7 días) al principio de la pantalla. Tomas, sueño y
pañales se calculan solo sobre ese periodo (`filterByPeriod()`/
`periodStart()` en `lib/stats.ts`, días de calendario completos: "7
días" = hoy y los 6 anteriores): un bebé cambia tanto en pocas semanas
que una media sobre todo el historial describe a un bebé que ya no
existe. Tendencia semanal, comparativa, mapa de actividad, crecimiento
y "Sueño esta semana" siguen sobre todo el historial - es justo lo que
miden. El PDF indica el periodo elegido (`period` en el payload).
"Sueño esta semana" (`WeeklySleep.vue`) ya no es una tarjeta suelta:
va dentro del bloque de Sueño, con el mismo rótulo pequeño que sus
otras gráficas. Las tarjetas de "Esta semana frente a la anterior" en
Tendencia semanal usan una rejilla de columnas iguales (`min-w-0`) con
rótulos cortos (Sueño/Tomas/Pañales) - con el flex anterior y rótulos
largos sin espacios ("Pañales/semana") se salían del bloque en
pantallas estrechas.

**Comparación con el periodo anterior** - con "7 días" o "30 días",
`filterPreviousPeriod()` toma los 7/30 días de calendario justo antes
del periodo y `summarizePeriodDeltas()` resta sus cifras de las del
periodo actual. Solo cinco, donde la evolución dice algo: tramo más
largo, sueño total al día, tomas al día y pañales con pis/con caca al
día; se muestran como una línea pequeña bajo la ficha ("+25min vs. los
7 días anteriores"), sin colores de "bien/mal" a propósito. `null` (no
se muestra) con "Todo" o si cualquiera de los dos periodos no tiene ese
dato. Viajan al PDF como `period_deltas`.

**Evolución del tramo más largo** - `summarizeWeeklyTrend()` calcula
también `longestStretchMinutes` por semana (el sueño más largo de cada
día con sueño de esa semana, de media) y Tendencia semanal lo dibuja
como una gráfica más, debajo de las horas de sueño por semana.

**Bandas de percentiles de la OMS** - `GrowthLineChart.vue` dibuja,
detrás de la línea del bebé, la zona del percentil 3 al 97, la del 15
al 85 y la mediana discontinua, para el sexo del bebé
(`babies.fetchGrowthReference()` → `GET /babies/{id}/growth-reference`,
las tablas LMS siguen viviendo solo en el backend). `referenceSamples()`
(`lib/growthReference.ts`) las recorta al tramo de fechas de la gráfica
(extremos interpolados + cada mes entero, mismo "mes medio" de 30,4375
días que el backend) y la escala vertical las incluye. Con bandas,
hasta una sola medición se dibuja (con una ventana de ±15 días), y el
área bajo la línea desaparece para no confundirse con ellas. Sin sexo o
fecha de nacimiento, o fuera de 0-24 meses, la gráfica sale como antes.

**Sueño, sin horarios "normales"** - se quitaron "Sueños registrados"
(un contador que solo crece) y "Hora habitual de acostarse/despertar"
(daban por hecho que un bebé tiene un horario fijo; también desapareció
la media circular de horas que las calculaba). En su lugar: **tramo más
largo** (el sueño seguido más largo de cada día, de media - el
indicador de "empieza a dormir del tirón") y **sueños al día**
(fragmentación). El **reparto día/noche** ya no toma "el sueño más
largo del día = la noche": cada minuto dormido cuenta como noche si cae
entre las 20:00 y las 08:00 (`nightMs()`, un sueño que cruza las 20:00
se reparte), dividido por los días que cubre el periodo.

**Pañales, por contenido y no por tipo** - se quitaron los % de
mojado/sucio/ambos (reflejaban sobre todo cómo se catalogó cada cambio)
y "Mojados al día". Cada cambio cuenta como "con pis" (mojado o ambos)
y/o "con caca" (sucio o ambos): **con pis al día**, **con caca al
día** y **cambios al día**, los tres con el mismo denominador de días.
Las dos gráficas de pis/caca por franja se unieron en una sola
**cambios por franja** (lo registrado es la hora del cambio, no la de
la deposición). Nuevos: **color de las cacas** del periodo (sin
interpretación clínica) y **última caca** ("hace 5 horas"), esta sobre
todo el historial (`findLastPoopAt()`) - es una pregunta sobre ahora.

**Resumen para la consulta** - el botón de descarga abre una hoja con
dos filas de la misma forma, cada una con "para quién es", qué lleva y
su propio botón Descargar: "Para ti" (las estadísticas completas, el PDF
de siempre con el periodo elegido) y "Para el pediatra" (el resumen de
una página, `api/resources/views/pdf/consult-summary.blade.php`). Las
preguntas para la consulta son opcionales y van plegadas tras un enlace
dentro de la fila del pediatra (`exportQuestionsOpen` en
`StatsView.vue`); el estado vive en la vista y no se guarda. El resumen
usa siempre los últimos 14 días (`SUMMARY_PERIOD = '14d'` en
`lib/stats.ts`, un periodo que no aparece en el selector) y el mismo
payload y endpoint que el completo, con `mode: 'summary'`, las
`questions` que se escriben (hasta 1000 caracteres) y
`high_temperatures` (las de 38 °C o más del periodo, como mucho 10). El
backend elige la plantilla según `mode` y filtra las vacunas puestas
dentro del periodo.

El PDF abre con una ficha grande del bebé (nombre, edad, sexo, fecha de
nacimiento y periodo), sigue con las secciones de crecimiento, tomas,
sueño (con una gráfica de las horas de los últimos 7 días, la duración
media de cada sueño y el tiempo despierto entre sueños), pañales (con
el color de las cacas y el total de cambios), temperatura, vacunas
(con la vitamina D como una fila más cuando las vacunas están activas) y
termina con las preguntas, que solo aparecen si se escribió alguna. Es
todo con datos que el frontend ya calculaba para el PDF completo, sin
endpoint nuevo.

**Export a PDF** - botón en la cabecera (icono descargar, mismo patrón
visual y de estados `exporting`/`justExported` que `ContractionsView.vue`),
deshabilitado mientras carga o si no hay ningún dato en los cuatro
bloques (`hasAnyStatsData`). Mantiene la misma regla de "todo el
cálculo vive en el frontend": en vez de mandar el historial crudo a un
endpoint nuevo que tendría que volver a calcular franjas/medias con una
zona horaria adivinada, `buildStatsExportPayload()` (en `lib/stats.ts`)
reempaqueta los cuatro `summarize*Stats()` que `StatsView.vue` ya tenía
calculados (único punto del código donde cruzan la frontera de la API
en camelCase, no snake_case - ver el comentario del propio archivo) y
`babies.exportStatsPdf()` lo manda por `POST
/babies/{id}/stats/export`, que solo valida la forma
(`ExportStatsRequest`) y renderiza (`StatsExportController` +
`pdf/stats.blade.php`, dompdf) - cero aritmética nueva en el backend,
mismo motivo por el que el resto de "Estadísticas" ya evita los
endpoints de predicción para esto. Devuelve el PDF como blob
autenticado por Bearer token (igual que Contracciones), no un enlace
directo. Dos sonidos propios en vez del `v-press` genérico (ninguno de
los dos export entraba en el barrido original de ~20 botones de
"Sonido y vibración al interactuar" - se añadieron después, y un "tap"
cualquiera no decía nada sobre lo que en realidad pasa):
`feedback.download()` al pulsar, antes de que el PDF exista siquiera, y
`feedback.downloadDone()` cuando `justExported` se activa - el segundo
evento real, independiente, de "ya está listo y descargado". El botón
de exportar de `ContractionsView.vue` (que nunca había llevado ni
`v-press`) gana exactamente los mismos dos, en el mismo punto de su
propio `onExportPdf()`. Ver "Sonido y vibración al interactuar" más
abajo para el timbre de cada uno. `buildStatsExportPayload()` recibe
un objeto `StatsExportOptions` (`weekComparison`/`weeklyTrend`/
`activityHeatmap`/`vitaminD`/`dailySleep`, todos opcionales con su
propio valor por defecto) como único argumento tras los cuatro bloques
siempre presentes (sueño/tomas/pañales/crecimiento) - sustituye a la
cadena de hasta 8 parámetros posicionales que tenía antes; quedó
anotado en el propio código que la siguiente estadística exportable
(`dailySleep`, la gráfica de "Sueño esta semana" - ver más abajo) era
el punto natural para hacer ese cambio, y así ha sido.

El PDF en sí (`api/resources/views/pdf/stats.blade.php`, ver
`api/README.md` para el detalle completo) tiene cabecera con el mismo
formato que la tarjeta principal del bebé en el dashboard, franjas
horarias y mediciones de crecimiento en rejilla de 2 por fila, y el
mismo pie de página que ya usa Contracciones.

**Siete estadísticas nuevas**, sustituyendo "primera/última toma del
día" (decían "a qué hora" pero no "qué tan bien" ni "cómo
evoluciona" - ver el propio `CHANGELOG.md` para el porqué completo de
cada una):

- **Reparto día/noche de sueño** - hoy por franja de reloj 20:00-08:00
  (ver "Sueño, sin horarios normales" más arriba). Una barra de
  progreso (`<span>` con `width` en %, no un gráfico aparte) con el
  total al día y el reparto debajo, en la propia tarjeta de Sueño.
- **Sueño más largo del periodo** - un dato de récord, visible aunque
  no haya datos suficientes para el resto de la sección (no depende de
  `hasEnoughData`, es un hecho puntual, no una media).
- **Regularidad del horario de tomas** - la desviación típica de los
  mismos huecos que ya promedia "cada cuánto come", traducida a "Muy
  regular"/"Regular"/"Variable" (`formatRegularity()`, umbrales
  orientativos de 30/60 min, no un estándar clínico) en vez de un
  número de minutos que no dice nada por sí solo.
- **Pañales con pis al día** (antes "mojados al día") - un indicador
  real que usan los pediatras para valorar si el bebé come suficiente.
  Junto a él, **cada cuánto se cambia** (`averageGapMinutes` en
  `DiaperStats`): tiempo medio entre cambios, con el mismo corte de 8 h
  que las tomas para no contar el tirón de la noche.
- **Velocidad de crecimiento** - lo ganado normalizado a "por semana"
  sobre el tiempo real entre el primer y el último registro
  (`weeklyRate`), junto al total acumulado que ya había.
- **Tendencia semanal** (`summarizeWeeklyTrend()`, agrupa por semana
  ISO - lunes a domingo, vía `mondayOf()`) - horas de sueño, tomas y
  pañales por semana en `WeeklyTrendChart.vue`, un gráfico de barras
  genérico (recibe `points`/`category`/`format-value` como props,
  reutilizado 3 veces en vez de triplicar el componente) con scroll
  horizontal - a diferencia de las 4 franjas horarias, el número de
  semanas crece con el historial real y no tiene un tope razonable.
  Una semana sin ningún sueño completado se distingue de "0 horas"
  (`sleepHours: null`, barra rayada en el gráfico) - no hay registro,
  no es que no durmiera nada. Sin umbral `MIN_SAMPLE_SIZE`, a
  diferencia del resto de "Estadísticas" - es un gráfico de tendencia,
  no una media puntual; una semana con poco dato se ve más baja/vacía
  en el propio gráfico, eso ya es información (mismo criterio que el
  gráfico de Crecimiento). Una comparativa "esta semana frente a la
  anterior" (`summarizeWeekComparison()` en `lib/stats.ts`, 3 fichas a
  todo el ancho de la tarjeta - sueño, tomas y pañales) compara solo
  semanas ISO YA COMPLETAS (la del domingo ya pasado) contra la
  anterior a esa, nunca la semana en curso: compararla contra una
  semana completa habría salido casi siempre "a la baja" solo por
  tener menos días transcurridos, no porque el patrón real hubiera
  cambiado (bug real, corregido tras un reporte - la versión anterior
  sí comparaba contra la semana en curso y las tomas/pañales de la
  semana salían en negativo sistemáticamente). Son siempre las dos últimas
  del calendario, no las dos últimas con datos: `null` si falta alguna de ellas.
- **Mapa de actividad semanal** (`summarizeActivityHeatmap()`) -
  rejilla 7×24 con la densidad combinada de toma+sueño+pañal,
  `ActivityHeatmap.vue`. Siempre devuelve las 168 celdas (una por
  día×hora, aunque estén a 0) para que el componente no tenga que
  rellenar huecos; cada celda es un `<button>` con su propia opacidad
  (mínimo 0.12, no 0, para que una celda con poca actividad real siga
  siendo visible frente a una vacía) - tocarla muestra el detalle
  exacto debajo de la rejilla en vez de una burbuja flotante (más
  simple de implementar de forma fiable, sin preocuparse de que se
  salga del borde de la tarjeta). Día de la semana en formato "narrow"
  (L/M/X/J/V/S/D) sacado vía `Intl` a partir de una fecha ancla real
  (2024-01-01, un lunes de verdad, nunca mostrada) en vez de una
  tabla de traducciones a mano.

El gráfico de barras de tendencia semanal y el mapa de actividad
también se exportan al PDF, adaptados a lo que dompdf puede dibujar
sin flexbox/grid: la tendencia como una barra HORIZONTAL por semana
(`width` en % en vez de la altura dinámica de `WeeklyTrendChart.vue`)
y el mapa como una tabla 7×24 con el color de fondo de cada celda
según la densidad, en vez del grid con opacidad CSS de pantalla - ver
`StatsExportController::weeklyTrendPoints()`/`heatmapGrid()` del lado
backend. La comparativa "esta semana frente a la anterior" también se
exporta, como una sección propia (`week_comparison` en
`buildStatsExportPayload()`).

Bajo el título de "Mapa de actividad" hay un subtítulo corto que
explica qué muestra la rejilla (cuándo suele haber más tomas/pañales/
sueño por día y hora) - sin él, el título solo más la pista "toca una
celda" no dejaba claro para qué sirve a un cuidador que lo ve por
primera vez.

## Despliegue

En producción ([odeirz.github.io/PequeDex](https://odeirz.github.io/PequeDex/)):
GitHub Pages, desplegado por el job `deploy-pages` de
`.github/workflows/ci.yml` (`actions/upload-pages-artifact` +
`actions/deploy-pages`) en cada push a `main` — migrado desde Cloudflare
Pages el 2026-09-19 (`pequedex.pages.dev` quedó en un rango de IP de
Cloudflare inalcanzable desde varias redes, ver CHANGELOG). `VITE_API_URL`
apuntando a la API real en Render se pasa como variable de entorno del
propio step de build en el workflow (antes vivía como variable de build de
Cloudflare Pages) — Vite la incrusta en el bundle en build time, no se lee
en runtime.

GitHub Pages sirve un *project page* bajo `/PequeDex/`, no en la raíz del
dominio — `vite.config.ts` fija `base: '/PequeDex/'`, y el favicon en
`index.html` usa `%BASE_URL%favicon.svg` en vez de una ruta absoluta para
no quedar roto (Vite no reescribe automáticamente rutas `/…` sueltas en el
HTML, solo assets que él mismo procesa). Vue Router va en modo `history`
(URLs sin `#`), pero a diferencia de Cloudflare Pages, **GitHub Pages no
tiene *fallback* de SPA integrado** — cualquier ruta que no sea la raíz
devuelve un 404 real de servidor en un refresh o un enlace directo. Se
resuelve con la técnica estándar `spa-github-pages`: `public/404.html`
redirige codificando la ruta real en la query string, y un script en
`index.html` la restaura con `history.replaceState()` antes de que
vue-router arranque — el usuario nunca ve la página 404 ni un cambio
visible de URL.
