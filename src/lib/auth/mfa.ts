/**
 * Two-step sign-in rules shared by middleware, the sign-in page and
 * Settings. Supabase Auth keeps the factors; a session that passed a
 * second step carries `aal2`.
 */

export interface FactorLike {
  id: string
  factor_type?: string
  status?: string
  friendly_name?: string | null
  created_at?: string
}

/** Factors that finished setup (half-done setups don't count). */
export function verifiedFactors<T extends FactorLike>(factors: readonly T[] | null | undefined): T[] {
  return (factors ?? []).filter((f) => f.status === 'verified' && (f.factor_type === 'totp' || f.factor_type === 'webauthn'))
}

/** True when this person has a second step set up but this session hasn't done it. */
export function needsSecondStep(currentLevel: string | null | undefined, factors: readonly FactorLike[] | null | undefined): boolean {
  return currentLevel !== 'aal2' && verifiedFactors(factors).length > 0
}

/** Where to go after the second step: only same-site paths, never back to auth pages. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/dashboard'
  if (/^\/(login|signup|verify|forgot-password|reset-password)(\/|\?|$)/.test(raw)) return '/dashboard'
  return raw.slice(0, 500)
}

/** API paths a half-signed-in session may still call (sign-out and the like). */
export function apiAllowedBeforeSecondStep(path: string): boolean {
  return path.startsWith('/api/auth/') || path === '/api/account/security'
}
