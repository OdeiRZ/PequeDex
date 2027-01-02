import { afterEach, describe, expect, it } from 'vitest'
import { focusContent } from '@/lib/focusContent'

describe('focusContent', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('moves the focus to the title of the screen', () => {
    document.body.innerHTML = '<button>x</button><main><p>a</p><h1>Vacunas</h1></main>'
    document.querySelector('button')!.focus()
    focusContent()
    expect(document.activeElement).toBe(document.querySelector('h1'))
  })

  it('goes to the content itself when there is no title', () => {
    document.body.innerHTML = '<main><p>a</p></main>'
    focusContent()
    expect(document.activeElement).toBe(document.querySelector('main'))
  })

  it('respects a screen that already put the focus somewhere, or with nothing to focus yet', () => {
    document.body.innerHTML = '<main><h1>Entrar</h1><input /></main>'
    document.querySelector('input')!.focus()
    focusContent()
    expect(document.activeElement).toBe(document.querySelector('input'))

    document.body.innerHTML = ''
    expect(() => focusContent()).not.toThrow()
  })
})
