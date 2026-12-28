import { describe, expect, it } from 'vitest'
import { emailKey, isRoleEmail, phoneKey, phoneLookupKeys, readPhone, samePhone, storablePhone } from './normalize'
import { dedupeByPhone, pickBestPhoneMatch } from '@/lib/contacts/dedupe'

describe('readPhone (Bangladesh default)', () => {
  const intl = '+8801712345678'
  it.each([
    '+8801712345678',
    '+880 1712-345678',
    '8801712345678',
    '00880 1712 345678',
    '01712345678',
    '017-1234-5678',
    '০১৭১২৩৪৫৬৭৮',
    '+৮৮০১৭১২৩৪৫৬৭৮',
    '+880 01712345678', // the common slip: country code plus trunk 0
  ])('reads %s as %s', (raw) => {
    expect(readPhone(raw).e164).toBe(intl)
    expect(readPhone(raw).kind).toBe('country')
  })

  it('keeps foreign numbers as they are', () => {
    expect(readPhone('+14155551212')).toEqual({ e164: '+14155551212', digits: '14155551212', kind: 'international' })
    expect(readPhone('0044 20 7946 0958').e164).toBe('+442079460958')
  })

  it('never guesses when a number does not fit', () => {
    expect(readPhone('1712345678').e164).toBeNull() // no trunk 0, no country code
    expect(readPhone('0123456').e164).toBeNull()
    expect(readPhone('02-9876543').e164).toBeNull() // landline: not the mobile format
    expect(storablePhone('1712345678')).toBe('1712345678')
    expect(storablePhone('  ')).toBeNull()
  })

  it('without a default country only + or 00 count', () => {
    expect(readPhone('01712345678', null).e164).toBeNull()
    expect(readPhone('+8801712345678', null).e164).toBe('+8801712345678')
  })

  it('compares numbers in any format', () => {
    expect(samePhone('01712345678', '+880 1712 345678')).toBe(true)
    expect(samePhone('01712345678', '01712345679')).toBe(false)
    expect(samePhone('', '')).toBe(false)
    expect(phoneKey('০১৭১২৩৪৫৬৭৮')).toBe('8801712345678')
  })

  it('looks up every saved spelling without rewriting', () => {
    expect(phoneLookupKeys('+8801712345678').sort()).toEqual(['01712345678', '8801712345678', '88001712345678'].sort())
    expect(phoneLookupKeys('01712345678')).toContain('8801712345678')
  })
})

describe('emails', () => {
  it('compares trimmed, lower case', () => {
    expect(emailKey('  Rahim@Example.COM ')).toBe('rahim@example.com')
    expect(emailKey('rahim@example.com')).not.toBe(emailKey('rahim2@example.com'))
    expect(emailKey('')).toBeNull()
  })
  it('spots shared mailboxes', () => {
    expect(isRoleEmail('info@acme.com')).toBe(true)
    expect(isRoleEmail('Sales@acme.com')).toBe(true)
    expect(isRoleEmail('rahim@acme.com')).toBe(false)
  })
})

describe('contact matching uses the default country', () => {
  it('picks a contact saved in local form for an international number', () => {
    const c = [{ id: 'a', phone: '01712345678' }]
    expect(pickBestPhoneMatch(c, '8801712345678', 'BD')?.id).toBe('a')
    expect(pickBestPhoneMatch(c, '8801712345678', null)).toBeNull()
  })
  it('imports local numbers as international and drops in-file repeats', () => {
    const r = dedupeByPhone([{ phone: '01712345678' }, { phone: '+880 1712 345678' }, { phone: '12345' }], 'BD')
    expect(r.unique).toEqual([{ phone: '+8801712345678' }])
    expect(r.duplicates).toBe(1)
    expect(r.invalid).toBe(1)
  })
})
