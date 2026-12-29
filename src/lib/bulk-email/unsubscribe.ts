/** Signed unsubscribe links: the token names the workspace and address, so nobody can unsubscribe someone else. */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

function key(): Buffer {
  const raw = process.env.UNSUBSCRIBE_SECRET?.trim() || process.env.ENCRYPTION_KEYS?.trim() || process.env.ENCRYPTION_KEY?.trim() || ''
  if (!raw) throw new Error('Unsubscribe links need ENCRYPTION_KEY (or UNSUBSCRIBE_SECRET)')
  return createHash('sha256').update(`wacrm-unsubscribe\0${raw}`).digest()
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const mac = (body: string, k: Buffer) => createHmac('sha256', k).update(body).digest().subarray(0, 16)

export function signUnsubscribe(accountId: string, email: string, k: Buffer = key()): string {
  const body = `${accountId}|${email.toLowerCase()}`
  return `${Buffer.from(body).toString('base64url')}.${mac(body, k).toString('base64url')}`
}

export function verifyUnsubscribe(token: unknown, k?: Buffer): { accountId: string; email: string } | null {
  if (typeof token !== 'string' || token.length > 800) return null
  const [b, m] = token.split('.')
  if (!b || !m) return null
  let body: string
  try {
    body = Buffer.from(b, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const want = mac(body, k ?? key())
  const got = Buffer.from(m, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  const [accountId, email] = body.split('|')
  if (!UUID.test(accountId ?? '') || !email || !email.includes('@')) return null
  return { accountId, email }
}

/** "a***@example.com", for showing on the unsubscribe page. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split('@')
  return `${user.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, user.length - 1)))}@${domain}`
}
