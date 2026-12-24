import { randomBytes, timingSafeEqual } from 'node:crypto'

/** OAuth `state`: random, kept in a short-lived httpOnly cookie. */
export const OAUTH_COOKIE = 'cal_oauth'
export const OAUTH_COOKIE_PATH = '/api/calendar/oauth'

export function newOAuthState(provider: string): { state: string; cookie: string } {
  const state = randomBytes(24).toString('base64url')
  return { state, cookie: `${provider}.${state}` }
}

export function checkOAuthState(provider: string, cookie: string | undefined, state: string | null): boolean {
  if (!cookie || !state) return false
  const want = Buffer.from(`${provider}.${state}`)
  const got = Buffer.from(cookie)
  return want.length === got.length && timingSafeEqual(want, got)
}
