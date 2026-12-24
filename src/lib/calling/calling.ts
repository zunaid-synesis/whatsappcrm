/**
 * Click-to-call: turns a contact's number into a softphone link, based
 * on the workspace's Settings → Calling. Pure and shared by the browser
 * and the server.
 */

export const CALL_PROVIDERS = [
  'tel',
  'sip',
  'callto',
  'teams',
  'zoom',
  'ringcentral',
  '3cx',
  'custom',
] as const
export type CallProvider = (typeof CALL_PROVIDERS)[number]

export const NUMBER_FORMATS = ['e164', 'digits', 'prefix'] as const
export type NumberFormat = (typeof NUMBER_FORMATS)[number]

export interface CallingSettings {
  enabled: boolean
  provider: CallProvider
  custom_template: string | null
  number_format: NumberFormat
  dial_prefix: string | null
  sip_domain: string | null
  integration_enabled: boolean
  log_calls: boolean
}

export const DEFAULT_CALLING: CallingSettings = {
  enabled: false,
  provider: 'tel',
  custom_template: null,
  number_format: 'e164',
  dial_prefix: null,
  sip_domain: null,
  integration_enabled: false,
  log_calls: true,
}

/** Link templates. `{number}` is the formatted, URL-encoded number;
 *  `{domain}` the SIP domain. */
export const PROVIDER_TEMPLATES: Record<Exclude<CallProvider, 'custom'>, string> = {
  tel: 'tel:{number}',
  sip: 'sip:{number}@{domain}',
  callto: 'callto:{number}',
  teams: 'msteams://teams.microsoft.com/l/call/0/0?users=4:{number}',
  zoom: 'zoomphonecall://{number}',
  ringcentral: 'rcmobile://call?number={number}',
  '3cx': 'tel:{number}',
}

/** Schemes a custom template may never use. */
const BLOCKED_SCHEME = /^(javascript|data|vbscript|file|blob|about|http|ws|wss|ftp):/i

/**
 * A custom link must contain {number} and start with a plain app scheme
 * (myphone:, microsip:, https: for web dialers). Script, data and file
 * schemes are refused so a link can't run code in the CRM.
 */
export function isSafeTemplate(template: string): boolean {
  const t = template.trim()
  if (!t.includes('{number}') || t.length > 500) return false
  if (BLOCKED_SCHEME.test(t)) return false
  return /^[a-z][a-z0-9+.-]{1,30}:/i.test(t)
}

/** Digits only, keeping a leading + if the number had one. */
export function cleanNumber(raw: string | null | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (!digits) return ''
  return trimmed.startsWith('+') || trimmed.startsWith('00') ? `+${digits.replace(/^00/, '')}` : digits
}

/** True when the contact has a number worth calling (Messenger-only
 *  contacts store ''). */
export function hasCallableNumber(raw: string | null | undefined): boolean {
  return cleanNumber(raw).replace('+', '').length >= 5
}

/**
 * Number in the workspace's chosen format. WhatsApp numbers are stored
 * as international digits, so "e164" adds the +.
 */
export function formatNumber(raw: string, s: Pick<CallingSettings, 'number_format' | 'dial_prefix'>): string {
  const n = cleanNumber(raw)
  const digits = n.replace('+', '')
  switch (s.number_format) {
    case 'digits':
      return digits
    case 'prefix':
      return `${s.dial_prefix ?? ''}${digits}`
    default:
      return `+${digits}`
  }
}

/** The softphone link for this number, or null if calling isn't set up. */
export function buildCallLink(raw: string, s: CallingSettings): string | null {
  if (!s.enabled || !hasCallableNumber(raw)) return null
  const template =
    s.provider === 'custom' ? (s.custom_template ?? '') : PROVIDER_TEMPLATES[s.provider]
  if (!template || (s.provider === 'custom' && !isSafeTemplate(template))) return null
  // The formatted number is only digits, + * and #. Keep + readable
  // (some softphones don't decode %2B); # must be escaped in a URL.
  const number = formatNumber(raw, s).replace(/[^0-9+*#]/g, '').replaceAll('#', '%23')
  if (s.provider === 'sip' && !s.sip_domain) return `sip:${number}`
  return template
    .replaceAll('{number}', number)
    .replaceAll('{domain}', s.sip_domain ?? '')
}

/** Validates an admin's PUT body. Unknown keys are ignored. */
export function validateCallingInput(
  input: unknown,
): { ok: true; value: Partial<CallingSettings> } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Expected an object' }
  }
  const i = input as Record<string, unknown>
  const out: Partial<CallingSettings> = {}
  for (const key of ['enabled', 'integration_enabled', 'log_calls'] as const) {
    if (key in i) {
      if (typeof i[key] !== 'boolean') return { ok: false, error: `${key} must be true or false` }
      out[key] = i[key] as boolean
    }
  }
  if ('provider' in i) {
    if (!CALL_PROVIDERS.includes(i.provider as CallProvider)) return { ok: false, error: 'Unknown softphone' }
    out.provider = i.provider as CallProvider
  }
  if ('number_format' in i) {
    if (!NUMBER_FORMATS.includes(i.number_format as NumberFormat)) return { ok: false, error: 'Unknown number format' }
    out.number_format = i.number_format as NumberFormat
  }
  if ('custom_template' in i) {
    const v = i.custom_template
    if (v === null || v === '') out.custom_template = null
    else if (typeof v !== 'string' || !isSafeTemplate(v)) {
      return { ok: false, error: 'The link must contain {number} and use a phone app scheme (not javascript:, data: or http:)' }
    } else out.custom_template = v.trim()
  }
  if ('dial_prefix' in i) {
    const v = i.dial_prefix
    if (v === null || v === '') out.dial_prefix = null
    else if (typeof v !== 'string' || !/^[0-9*#]{1,6}$/.test(v)) return { ok: false, error: 'Prefix: up to 6 digits, * or #' }
    else out.dial_prefix = v
  }
  if ('sip_domain' in i) {
    const v = i.sip_domain
    if (v === null || v === '') out.sip_domain = null
    else if (typeof v !== 'string' || !/^[A-Za-z0-9.-]{1,253}$/.test(v.trim())) return { ok: false, error: 'SIP domain: a host name like pbx.example.com' }
    else out.sip_domain = v.trim().toLowerCase()
  }
  return { ok: true, value: out }
}

/** Phones and tablets get Copy / Call-with-phone instead of a softphone link. */
export function isTouchDevice(ua: string, maxTouchPoints: number): boolean {
  return /android|iphone|ipad|ipod|mobile/i.test(ua) || (/macintosh/i.test(ua) && maxTouchPoints > 1)
}
