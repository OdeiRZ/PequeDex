// Pins the test environment's language so i18n.ts's own navigator.language
// fallback (used only when no locale is stored yet) resolves
// deterministically - jsdom/Node's own default tracks the host's OS/CI
// locale (confirmed 'en-US' here, on GitHub Actions runners too), not
// Odei's own Spanish Windows. No test currently asserts hardcoded Spanish
// text against the very first render, so nothing is broken today - this
// is preventive, closing the exact gap that broke LudoDex's identical
// fallback the moment a test did assert that (see its own test-setup.ts).
Object.defineProperty(window.navigator, 'language', {
  value: 'es-ES',
  configurable: true,
})

// La app pide el inglés aparte y solo si hace falta (ver i18n.ts); las pruebas cambian de
// idioma sin esperar, así que aquí ya está. Con import() para que `navigator.language`, de
// arriba, quede fijado antes.
const { loadLocale } = await import('@/i18n')
await loadLocale('en')
