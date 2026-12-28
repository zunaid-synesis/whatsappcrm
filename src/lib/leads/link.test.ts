import { describe, expect, it } from 'vitest'
import { contactFill } from './link'

describe('contactFill', () => {
  it('copies only what the chat contact is missing', () => {
    expect(
      contactFill({ phone: '', email: null, company: 'Acme' }, { phone: '+8801711000000', email: 'a@b.co', company: 'Other' }),
    ).toEqual({ phone: '+8801711000000', email: 'a@b.co' })
  })
  it('never overwrites existing values', () => {
    expect(contactFill({ phone: '+1', email: 'x@y.z', company: 'Acme' }, { phone: '+2', email: 'a@b.co', company: 'B' })).toEqual({})
  })
  it('ignores blank lead values', () => {
    expect(contactFill({ phone: null, email: null, company: null }, { phone: '  ', email: null, company: '' })).toEqual({})
  })
})
