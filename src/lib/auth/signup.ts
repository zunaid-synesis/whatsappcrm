// ============================================================
// Where sign-up sends a new user. Pure so it can be unit tested
// (vitest runs without a DOM).
// ============================================================

/** Path after sign-up: the invite page when signing up from an
 *  invitation link (so they can accept and join the team), otherwise
 *  the dashboard. */
export function postSignupPath(inviteToken: string | null | undefined): string {
  const token = inviteToken?.trim()
  return token ? `/join/${encodeURIComponent(token)}` : '/dashboard'
}

/**
 * What to do once `supabase.auth.signUp` succeeds. With email
 * confirmation OFF in Supabase, sign-up returns a session straight
 * away and no email is sent — so go to `postSignupPath` now. Showing
 * "check your email" there strands an invitee outside the team: they
 * never reach the accept step and keep the personal account created
 * on sign-up. With confirmation ON there's no session yet; the emailed
 * link carries them to the same place via /auth/callback.
 */
export function signupOutcome(
  hasSession: boolean,
  inviteToken: string | null | undefined,
): { kind: 'redirect'; to: string } | { kind: 'check_email' } {
  return hasSession
    ? { kind: 'redirect', to: postSignupPath(inviteToken) }
    : { kind: 'check_email' }
}
