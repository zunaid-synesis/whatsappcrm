import { describe, it, expect } from 'vitest'
import { postSignupPath, signupOutcome } from './signup'

describe('postSignupPath', () => {
  it('sends invitees to the invite page and others to the dashboard', () => {
    expect(postSignupPath('abc123')).toBe('/join/abc123')
    expect(postSignupPath('a/b')).toBe('/join/a%2Fb')
    expect(postSignupPath(null)).toBe('/dashboard')
    expect(postSignupPath('  ')).toBe('/dashboard')
  })
})

describe('signupOutcome', () => {
  it('redirects at once when sign-up returned a session (confirmation off)', () => {
    expect(signupOutcome(true, 'tok')).toEqual({ kind: 'redirect', to: '/join/tok' })
    expect(signupOutcome(true, null)).toEqual({ kind: 'redirect', to: '/dashboard' })
  })

  it('asks to check email when confirmation is required', () => {
    expect(signupOutcome(false, 'tok')).toEqual({ kind: 'check_email' })
  })
})
