/**
 * Duplicate rules: pure code, no AI, no I/O.
 *
 *   strong    same phone in any format
 *   possible  same email with a different (or missing) phone;
 *             a shared number (on 3+ records) or a shared mailbox (info@);
 *             a phone or email the customer typed in a chat
 *
 * A similar name is never a match on its own; it only nudges confidence.
 */
import { emailKey, isRoleEmail, phoneKey, readPhone, asciiDigits, type CountryCode } from '@/lib/phone/normalize'

export type DupKind = 'contact' | 'lead'
export type DupStrength = 'strong' | 'possible'
export type DupReason = 'phone' | 'shared_phone' | 'email' | 'role_email' | 'chat_phone' | 'chat_email' | 'lead_link'

export interface DupRecord {
  id: string
  phone: string | null
  email: string | null
  name: string | null
}

export interface PairFinding {
  a: string
  b: string
  reason: DupReason
  strength: DupStrength
  confidence: number
  /** Phone/email keys of both records when found: a "not a duplicate" pair comes back only if this changes. */
  signature: string
  detail: Record<string, string | number | null>
}

/** A number on this many records of one kind counts as shared (an office line). */
export const SHARED_PHONE_MIN = 3
const MIN_PHONE_KEY = 8

export function orderPair(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x]
}

function keyOf(r: Pick<DupRecord, 'phone' | 'email'>, country: CountryCode | null): string {
  const p = r.phone ? phoneKey(r.phone, country) : ''
  return `${p.length >= MIN_PHONE_KEY ? p : ''}|${emailKey(r.email) ?? ''}`
}

/** Both records' phone/email keys, order-independent. */
export function pairSignature(r1: DupRecord, r2: DupRecord, country: CountryCode | null): string {
  return [keyOf(r1, country), keyOf(r2, country)].sort().join('~')
}

function nameTokens(n: string | null): Set<string> {
  return new Set(
    String(n ?? '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((t) => t.length > 1),
  )
}

/** True when the names share a word (only ever adds a little confidence). */
export function namesAlike(a: string | null, b: string | null): boolean {
  const ta = nameTokens(a)
  if (!ta.size) return false
  for (const t of nameTokens(b)) if (ta.has(t)) return true
  return false
}

const STRENGTH_RANK: Record<DupStrength, number> = { possible: 1, strong: 2 }

/** The better of two findings for one pair. */
export function stronger(x: PairFinding, y: PairFinding): PairFinding {
  if (STRENGTH_RANK[x.strength] !== STRENGTH_RANK[y.strength]) return STRENGTH_RANK[x.strength] > STRENGTH_RANK[y.strength] ? x : y
  return x.confidence >= y.confidence ? x : y
}

/**
 * Compare one record with candidates of the same kind.
 * `phoneCount` = how many records of this kind carry each phone key
 * (to spot shared numbers); missing keys count as 2 (the pair itself).
 */
export function findPairs(
  target: DupRecord,
  candidates: DupRecord[],
  country: CountryCode | null,
  phoneCount: (key: string) => number = () => 2,
): PairFinding[] {
  const tp = target.phone ? phoneKey(target.phone, country) : ''
  const te = emailKey(target.email)
  const byPair = new Map<string, PairFinding>()
  for (const c of candidates) {
    if (c.id === target.id) continue
    const cp = c.phone ? phoneKey(c.phone, country) : ''
    const ce = emailKey(c.email)
    const alike = namesAlike(target.name, c.name)
    const [a, b] = orderPair(target.id, c.id)
    const sig = pairSignature(target, c, country)
    let f: PairFinding | null = null
    if (tp.length >= MIN_PHONE_KEY && tp === cp) {
      const shared = phoneCount(tp) >= SHARED_PHONE_MIN
      f = shared
        ? { a, b, reason: 'shared_phone', strength: 'possible', confidence: alike ? 60 : 45, signature: sig, detail: { phone: tp } }
        : { a, b, reason: 'phone', strength: 'strong', confidence: alike ? 99 : 95, signature: sig, detail: { phone: tp } }
    }
    if (te && te === ce) {
      const role = isRoleEmail(te)
      const g: PairFinding = role
        ? { a, b, reason: 'role_email', strength: 'possible', confidence: alike ? 50 : 35, signature: sig, detail: { email: te } }
        : { a, b, reason: 'email', strength: 'possible', confidence: alike ? 80 : 65, signature: sig, detail: { email: te } }
      f = f ? stronger(f, g) : g
    }
    if (f) {
      const prev = byPair.get(`${a}:${b}`)
      byPair.set(`${a}:${b}`, prev ? stronger(prev, f) : f)
    }
  }
  return [...byPair.values()]
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
// A run of digits with optional +, spaces, dots, dashes, brackets: 8–20 chars.
const PHONE_RE = /\+?[\d০-৯][\d০-৯\s().-]{6,18}[\d০-৯]/g

export interface ChatValues {
  phones: { raw: string; e164: string }[]
  emails: string[]
}

/**
 * Phone numbers and emails a customer typed in a message. Only numbers
 * the shared reader is sure of (country format, or + / 00) count.
 */
export function extractChatValues(text: string | null | undefined, country: CountryCode | null): ChatValues {
  const s = String(text ?? '').slice(0, 4000)
  const emails = [...new Set((s.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()))].slice(0, 5)
  const phones = new Map<string, string>()
  for (const raw of s.match(PHONE_RE) ?? []) {
    const r = readPhone(raw, country)
    if (r.e164 && !phones.has(r.e164)) phones.set(r.e164, raw.trim())
  }
  return { phones: [...phones].slice(0, 5).map(([e164, raw]) => ({ raw, e164 })), emails }
}

/**
 * Code's check on a value an AI says it found: does it really appear in
 * the message? (Phones compared in any format, emails case-blind.)
 */
export function valueAppearsIn(text: string | null | undefined, value: string, country: CountryCode | null): boolean {
  const v = String(value ?? '').trim()
  if (!v) return false
  if (v.includes('@')) return String(text ?? '').toLowerCase().includes(v.toLowerCase())
  const want = readPhone(v, country).e164
  if (!want) return false
  return extractChatValues(asciiDigits(String(text ?? '')), country).phones.some((p) => p.e164 === want)
}

/** Mask a value for display in lists: +8801712•••678, ra•••@example.com. */
export function maskValue(v: string): string {
  if (v.includes('@')) {
    const [local, domain] = v.split('@')
    return `${local.slice(0, 2)}•••@${domain}`
  }
  return v.length > 7 ? `${v.slice(0, v.length - 6)}•••${v.slice(-3)}` : v
}
