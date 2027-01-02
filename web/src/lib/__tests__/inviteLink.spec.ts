import { describe, expect, it } from 'vitest'
import { inviteCodeFrom, inviteHash } from '@/lib/inviteLink'

describe('inviteLink', () => {
  it('carries the code in the fragment, which never reaches a server', () => {
    expect(inviteHash('AAAA1111')).toBe('#invitacion=AAAA1111')
    expect(inviteCodeFrom({ hash: inviteHash('AAAA1111'), query: {} })).toBe('AAAA1111')
  })

  it('still understands the links shared before', () => {
    expect(inviteCodeFrom({ hash: '', query: { invite_code: 'BBBB2222' } })).toBe('BBBB2222')
  })

  it('finds nothing in any other address', () => {
    expect(inviteCodeFrom({ hash: '', query: {} })).toBeNull()
    expect(inviteCodeFrom({ hash: '#contenido', query: { invite_code: ['a', 'b'] } })).toBeNull()
    expect(inviteCodeFrom({ hash: '#invitacion=', query: { invite_code: '' } })).toBeNull()
  })
})
