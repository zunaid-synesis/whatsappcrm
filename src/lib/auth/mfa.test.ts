import { describe, expect, it } from 'vitest'
import { apiAllowedBeforeSecondStep, needsSecondStep, safeNext, verifiedFactors } from './mfa'
import { installPromptDue } from '@/components/pwa/install-prompt-banner'

const totp = { id: 'a', factor_type: 'totp', status: 'verified' }
const half = { id: 'b', factor_type: 'totp', status: 'unverified' }
const key = { id: 'c', factor_type: 'webauthn', status: 'verified' }
const phone = { id: 'd', factor_type: 'phone', status: 'verified' }

describe('two-step sign-in rules', () => {
  it('counts only finished app and passkey methods', () => {
    expect(verifiedFactors([totp, half, key, phone]).map((f) => f.id)).toEqual(['a', 'c'])
    expect(verifiedFactors(null)).toEqual([])
  })
  it('asks for the second step only when one is set up and not yet done', () => {
    expect(needsSecondStep('aal1', [totp])).toBe(true)
    expect(needsSecondStep(null, [key])).toBe(true)
    expect(needsSecondStep('aal2', [totp])).toBe(false)
    expect(needsSecondStep('aal1', [half])).toBe(false)
    expect(needsSecondStep('aal1', [])).toBe(false)
  })
  it('only returns to same-site pages', () => {
    expect(safeNext('/leads?x=1')).toBe('/leads?x=1')
    expect(safeNext('https://evil.test')).toBe('/dashboard')
    expect(safeNext('//evil.test')).toBe('/dashboard')
    expect(safeNext('/\\evil.test')).toBe('/dashboard')
    expect(safeNext('/login')).toBe('/dashboard')
    expect(safeNext('/verify?next=/x')).toBe('/dashboard')
    expect(safeNext(null)).toBe('/dashboard')
  })
  it('keeps sign-out and the setup check open before the second step', () => {
    expect(apiAllowedBeforeSecondStep('/api/account/security')).toBe(true)
    expect(apiAllowedBeforeSecondStep('/api/leads')).toBe(false)
  })
  it('offers install again two weeks after "Not now"', () => {
    const now = Date.parse('2026-12-30T00:00:00Z')
    expect(installPromptDue(null, now)).toBe(true)
    expect(installPromptDue(String(now - 3 * 86_400_000), now)).toBe(false)
    expect(installPromptDue(String(now - 15 * 86_400_000), now)).toBe(true)
    expect(installPromptDue('junk', now)).toBe(true)
  })
})
