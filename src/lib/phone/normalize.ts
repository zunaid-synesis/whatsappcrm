/**
 * One shared way to read a phone number, for matching contacts and leads.
 *
 * Numbers arrive in many forms: "+880 1712-345678", "8801712345678",
 * "00880…", "01712345678", Bangla digits. With the workspace's default
 * country we turn the ones that clearly fit its format into the full
 * international form (+8801712345678). Anything that doesn't fit is kept
 * as typed: we never guess a country for a foreign or odd number.
 *
 * Pure: no I/O, safe in the browser and on the server.
 */

export type CountryCode = 'BD'

interface CountryRule {
  /** Country calling code, digits only. */
  dial: string
  /** Trunk prefix used when dialling inside the country. */
  trunk: string
  /** The national number (without trunk or country code). */
  national: RegExp
}

export const COUNTRIES: Record<CountryCode, CountryRule> = {
  // Bangladesh mobiles: 1[3-9] + 8 digits (e.g. 1712345678).
  BD: { dial: '880', trunk: '0', national: /^1[3-9]\d{8}$/ },
}

export const DEFAULT_COUNTRY: CountryCode = 'BD'

export function isCountryCode(v: unknown): v is CountryCode {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(COUNTRIES, v)
}

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯'

/** Bangla (and other Bengali-script) digits to ASCII. */
export function asciiDigits(s: string): string {
  return s.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)))
}

export interface PhoneReading {
  /** Full international form with "+", or null when we can't be sure. */
  e164: string | null
  /** Digits as typed (after Bangla digits and "00" are handled). */
  digits: string
  /** 'country': fits the default country; 'international': had + or 00; 'unknown': kept as typed. */
  kind: 'country' | 'international' | 'unknown'
}

/** Read a number using the default country's rules (null country = no national rules). */
export function readPhone(raw: string | null | undefined, country: CountryCode | null = DEFAULT_COUNTRY): PhoneReading {
  const s = asciiDigits(String(raw ?? '')).trim()
  const hadPlus = /^\+/.test(s)
  let digits = s.replace(/\D/g, '')
  const hadZeroZero = !hadPlus && digits.startsWith('00')
  if (hadZeroZero) digits = digits.slice(2)
  const explicit = hadPlus || hadZeroZero
  if (!digits) return { e164: null, digits: '', kind: 'unknown' }

  const rule = country ? COUNTRIES[country] : null
  if (rule) {
    // +880 1712…, 880 1712…, 00880 1712…, and the common slip +880 01712…
    if (digits.startsWith(rule.dial)) {
      let rest = digits.slice(rule.dial.length)
      if (rest.startsWith(rule.trunk) && rule.national.test(rest.slice(rule.trunk.length))) rest = rest.slice(rule.trunk.length)
      if (rule.national.test(rest)) return { e164: `+${rule.dial}${rest}`, digits, kind: 'country' }
    }
    // 01712… (national with trunk prefix), only without + / 00.
    if (!explicit && digits.startsWith(rule.trunk) && rule.national.test(digits.slice(rule.trunk.length))) {
      return { e164: `+${rule.dial}${digits.slice(rule.trunk.length)}`, digits, kind: 'country' }
    }
  }
  if (explicit && /^[1-9]\d{7,14}$/.test(digits)) return { e164: `+${digits}`, digits, kind: 'international' }
  return { e164: null, digits, kind: 'unknown' }
}

/** The number to store: international when sure, else as typed (trimmed). Never a guess. */
export function storablePhone(raw: string | null | undefined, country: CountryCode | null = DEFAULT_COUNTRY): string | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  const r = readPhone(s, country)
  return r.e164 ?? s
}

/** The digits key used to compare two numbers ("8801712345678"), or the typed digits when unsure. */
export function phoneKey(raw: string | null | undefined, country: CountryCode | null = DEFAULT_COUNTRY): string {
  const r = readPhone(raw, country)
  return r.e164 ? r.e164.slice(1) : r.digits
}

/** True when two numbers are the same number in any format. */
export function samePhone(a: string | null | undefined, b: string | null | undefined, country: CountryCode | null = DEFAULT_COUNTRY): boolean {
  const ka = phoneKey(a, country)
  const kb = phoneKey(b, country)
  return !!ka && ka.length >= 6 && ka === kb
}

/**
 * Every digits-only spelling a saved contact might have for this number,
 * for `phone_normalized IN (…)` lookups: the international digits, the
 * national form with trunk prefix, and the slip with both. Saved numbers
 * are never rewritten; lookups reach all forms instead.
 */
export function phoneLookupKeys(raw: string | null | undefined, country: CountryCode | null = DEFAULT_COUNTRY): string[] {
  const r = readPhone(raw, country)
  const keys = new Set<string>()
  if (r.digits) keys.add(r.digits)
  if (r.e164) {
    const intl = r.e164.slice(1)
    keys.add(intl)
    const rule = country ? COUNTRIES[country] : null
    if (rule && r.kind === 'country') {
      const national = intl.slice(rule.dial.length)
      keys.add(rule.trunk + national)
      keys.add(rule.dial + rule.trunk + national)
    }
  }
  return [...keys].filter((k) => k.length >= 6)
}

/** Email as compared: trimmed and lower case; null when empty. */
export function emailKey(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim().toLowerCase()
  return s && s.includes('@') ? s : null
}

const ROLE_LOCAL = /^(info|sales|admin|contact|support|hello|office|mail|hr|accounts?|billing|enquir(y|ies)|team|noreply|no-reply)$/

/** Shared mailbox like info@ or sales@: only ever a "possible" match. */
export function isRoleEmail(raw: string | null | undefined): boolean {
  const e = emailKey(raw)
  return !!e && ROLE_LOCAL.test(e.split('@')[0])
}
