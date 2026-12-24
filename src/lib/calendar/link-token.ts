import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Personal booking links ("Send booking link" in a chat).
 *
 * The token ties a booking to the chat it was sent from, so the booking
 * lands on that contact and conversation and the form comes pre-filled.
 * Layout (base64url, 70 chars): contact uuid (16) + conversation uuid
 * (16) + expiry in unix seconds (4) + HMAC-SHA256 truncated to 16.
 * Nothing in it is readable without the server, and it can't be forged
 * or pointed at another contact.
 */

export const LINK_TTL_DAYS = 30

export interface LinkClaims {
  contactId: string
  conversationId: string
  /** Expiry, ms since epoch. */
  expiresAt: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function secret(): Buffer {
  const raw =
    process.env.BOOKING_LINK_SECRET?.trim() ||
    process.env.ENCRYPTION_KEYS?.trim() ||
    process.env.ENCRYPTION_KEY?.trim() ||
    ''
  if (!raw) throw new Error('Booking links need ENCRYPTION_KEY (or BOOKING_LINK_SECRET)')
  return createHash('sha256').update(`wacrm-booking-link\0${raw}`).digest()
}

const uuidBytes = (id: string) => Buffer.from(id.replace(/-/g, ''), 'hex')
const bytesUuid = (b: Buffer) => {
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
const mac = (body: Buffer, key: Buffer) => createHmac('sha256', key).update(body).digest().subarray(0, 16)

export function signBookingLink(
  claims: { contactId: string; conversationId: string },
  now = Date.now(),
  key: Buffer = secret(),
): string {
  if (!UUID.test(claims.contactId) || !UUID.test(claims.conversationId)) throw new Error('Invalid ids')
  const exp = Buffer.alloc(4)
  exp.writeUInt32BE(Math.floor(now / 1000) + LINK_TTL_DAYS * 86400)
  const body = Buffer.concat([uuidBytes(claims.contactId), uuidBytes(claims.conversationId), exp])
  return Buffer.concat([body, mac(body, key)]).toString('base64url')
}

/** The claims, or null if the token is malformed, forged or expired. */
export function verifyBookingLink(token: unknown, now = Date.now(), key?: Buffer): LinkClaims | null {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{70}$/.test(token)) return null
  let k: Buffer
  try {
    k = key ?? secret()
  } catch {
    return null
  }
  const raw = Buffer.from(token, 'base64url')
  if (raw.length !== 52) return null
  const body = raw.subarray(0, 36)
  if (!timingSafeEqual(raw.subarray(36), mac(body, k))) return null
  const expiresAt = body.readUInt32BE(32) * 1000
  if (expiresAt < now) return null
  return { contactId: bytesUuid(body.subarray(0, 16)), conversationId: bytesUuid(body.subarray(16, 32)), expiresAt }
}
