import { describe, expect, it } from 'vitest'
import { extractChatValues, findPairs, maskValue, namesAlike, orderPair, pairSignature, valueAppearsIn, type DupRecord } from './core'

const rec = (id: string, phone: string | null, email: string | null = null, name: string | null = null): DupRecord => ({ id, phone, email, name })

describe('findPairs', () => {
  it('same phone in any format is a strong match, stored once', () => {
    const [f] = findPairs(rec('b', '01712345678'), [rec('a', '+880 1712-345678')], 'BD')
    expect(f).toMatchObject({ a: 'a', b: 'b', reason: 'phone', strength: 'strong' })
  })

  it('same email with different phones is only possible', () => {
    const [f] = findPairs(rec('a', '01712345678', 'Rahim@x.com'), [rec('b', '01812345678', 'rahim@x.com ')], 'BD')
    expect(f).toMatchObject({ reason: 'email', strength: 'possible' })
  })

  it('a shared office number is only possible', () => {
    const [f] = findPairs(rec('a', '01712345678'), [rec('b', '8801712345678')], 'BD', () => 4)
    expect(f).toMatchObject({ reason: 'shared_phone', strength: 'possible' })
  })

  it('a shared mailbox like info@ is only possible', () => {
    const [f] = findPairs(rec('a', null, 'info@acme.com'), [rec('b', null, 'INFO@acme.com')], 'BD')
    expect(f).toMatchObject({ reason: 'role_email', strength: 'possible' })
  })

  it('a similar name alone is never a match', () => {
    expect(findPairs(rec('a', '01712345678', null, 'Rahim Uddin'), [rec('b', '01912345678', null, 'Rahim Uddin')], 'BD')).toEqual([])
  })

  it('phone plus email keeps the strong reason', () => {
    const [f] = findPairs(rec('a', '01712345678', 'r@x.com'), [rec('b', '+8801712345678', 'r@x.com')], 'BD')
    expect(f.strength).toBe('strong')
  })

  it('signature changes when a phone or email changes', () => {
    const s1 = pairSignature(rec('a', '01712345678'), rec('b', null, 'r@x.com'), 'BD')
    expect(pairSignature(rec('b', null, 'r@x.com'), rec('a', '+8801712345678'), 'BD')).toBe(s1)
    expect(pairSignature(rec('a', '01712345679'), rec('b', null, 'r@x.com'), 'BD')).not.toBe(s1)
  })

  it('helpers', () => {
    expect(orderPair('b', 'a')).toEqual(['a', 'b'])
    expect(namesAlike('Rahim Uddin', 'rahim')).toBe(true)
    expect(namesAlike('Rahim', 'Karim')).toBe(false)
    expect(maskValue('+8801712345678')).toBe('+8801712•••678')
    expect(maskValue('rahim@x.com')).toBe('ra•••@x.com')
  })
})

describe('chat values', () => {
  it('finds numbers and emails a customer typed', () => {
    const v = extractChatValues('my number is 017 1234 5678, email Rahim@X.com. Order #12345', 'BD')
    expect(v.phones.map((p) => p.e164)).toEqual(['+8801712345678'])
    expect(v.emails).toEqual(['rahim@x.com'])
  })
  it('reads Bangla digits', () => {
    expect(extractChatValues('নম্বর ০১৭১২৩৪৫৬৭৮', 'BD').phones[0].e164).toBe('+8801712345678')
  })
  it('confirms a value really appears in the message', () => {
    const text = 'call me on +880 1712-345678'
    expect(valueAppearsIn(text, '01712345678', 'BD')).toBe(true)
    expect(valueAppearsIn(text, '01812345678', 'BD')).toBe(false)
    expect(valueAppearsIn(text, 'x@y.com', 'BD')).toBe(false)
  })
})
