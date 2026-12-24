import { describe, expect, it } from 'vitest'
import {
  buildCallLink,
  cleanNumber,
  DEFAULT_CALLING,
  formatNumber,
  hasCallableNumber,
  isSafeTemplate,
  isTouchDevice,
  validateCallingInput,
  type CallingSettings,
} from './calling'

const on = (over: Partial<CallingSettings> = {}): CallingSettings => ({ ...DEFAULT_CALLING, enabled: true, ...over })
const N = '8801712345678'

describe('numbers', () => {
  it('cleans', () => {
    expect(cleanNumber(' +880 1712-345678 ')).toBe('+8801712345678')
    expect(cleanNumber('008801712345678')).toBe('+8801712345678')
    expect(cleanNumber('')).toBe('')
    expect(hasCallableNumber('')).toBe(false)
    expect(hasCallableNumber(N)).toBe(true)
  })
  it('formats', () => {
    expect(formatNumber(N, { number_format: 'e164', dial_prefix: null })).toBe('+8801712345678')
    expect(formatNumber('+' + N, { number_format: 'digits', dial_prefix: null })).toBe(N)
    expect(formatNumber(N, { number_format: 'prefix', dial_prefix: '9' })).toBe('9' + N)
  })
})

describe('buildCallLink: one link per preset', () => {
  it.each([
    ['tel', 'tel:+8801712345678'],
    ['callto', 'callto:+8801712345678'],
    ['teams', 'msteams://teams.microsoft.com/l/call/0/0?users=4:+8801712345678'],
    ['zoom', 'zoomphonecall://+8801712345678'],
    ['ringcentral', 'rcmobile://call?number=+8801712345678'],
    ['3cx', 'tel:+8801712345678'],
  ] as const)('%s', (provider, link) => {
    expect(buildCallLink(N, on({ provider }))).toBe(link)
  })

  it('sip with and without a domain', () => {
    expect(buildCallLink(N, on({ provider: 'sip', sip_domain: 'pbx.example.com', number_format: 'digits' }))).toBe(
      'sip:8801712345678@pbx.example.com',
    )
    expect(buildCallLink(N, on({ provider: 'sip', number_format: 'digits' }))).toBe('sip:8801712345678')
  })

  it('escapes # and keeps + as is', () => {
    expect(buildCallLink(N, on({ number_format: 'prefix', dial_prefix: '*9#' }))).toBe('tel:*9%238801712345678')
  })

  it('custom template', () => {
    expect(
      buildCallLink(N, on({ provider: 'custom', custom_template: 'microsip:{number}', number_format: 'prefix', dial_prefix: '0' })),
    ).toBe('microsip:08801712345678')
  })

  it('nothing when off, no number, or an unsafe template', () => {
    expect(buildCallLink(N, { ...DEFAULT_CALLING })).toBeNull()
    expect(buildCallLink('', on())).toBeNull()
    expect(buildCallLink(N, on({ provider: 'custom', custom_template: 'javascript:alert({number})' }))).toBeNull()
  })
})

describe('isSafeTemplate', () => {
  it.each(['tel:{number}', 'myphone://dial?n={number}', 'https://dialer.example.com/?n={number}'])('allows %s', (t) =>
    expect(isSafeTemplate(t)).toBe(true),
  )
  it.each(['javascript:{number}', 'JavaScript:x({number})', 'data:text/html,{number}', 'http://x/{number}', 'tel:123', '{number}'])(
    'refuses %s',
    (t) => expect(isSafeTemplate(t)).toBe(false),
  )
})

describe('validateCallingInput', () => {
  it('keeps known, valid fields', () => {
    expect(
      validateCallingInput({ enabled: true, provider: 'sip', sip_domain: 'PBX.Example.com', dial_prefix: '', extra: 1 }),
    ).toEqual({ ok: true, value: { enabled: true, provider: 'sip', sip_domain: 'pbx.example.com', dial_prefix: null } })
  })
  it.each([
    { enabled: 'yes' },
    { provider: 'skype' },
    { number_format: 'local' },
    { custom_template: 'javascript:{number}' },
    { dial_prefix: '9a' },
    { sip_domain: 'evil.com/path' },
  ])('refuses %j', (i) => expect(validateCallingInput(i).ok).toBe(false))
})

describe('isTouchDevice', () => {
  it('detects phones and iPads', () => {
    expect(isTouchDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5)).toBe(true)
    expect(isTouchDevice('Mozilla/5.0 (Linux; Android 15) Mobile', 5)).toBe(true)
    expect(isTouchDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
    expect(isTouchDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0)).toBe(false)
  })
})
