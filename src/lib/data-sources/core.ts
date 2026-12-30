// CC10: Mixpanel and other data sources — pure helpers, no I/O.

import { emailKey, phoneKey, phoneLookupKeys, readPhone, type CountryCode } from '@/lib/phone/normalize'

export type MixpanelRegion = 'us' | 'eu' | 'in'
export type LeadMatchField = 'phone' | 'email' | 'app_user_id'
export type MatchMode = 'distinct_id' | 'profile_property'

/** One way to find a lead: a lead value and (profile mode) the Mixpanel property holding it. */
export interface MatchRule {
  field: LeadMatchField
  /** e.g. $phone; null in distinct_id mode. */
  property: string | null
}

export interface MixpanelConfig {
  region: MixpanelRegion
  project_id: string
  username: string
  /** How a lead is found in Mixpanel. */
  match_mode: MatchMode
  /** Lead values compared, tried in order (phone, then email, ...). */
  match: MatchRule[]
  /** How far back the first sync reads events. */
  lookback_days: number
}

export const DEFAULT_MIXPANEL: MixpanelConfig = {
  region: 'us',
  project_id: '',
  username: '',
  match_mode: 'profile_property',
  match: [
    { field: 'phone', property: '$phone' },
    { field: 'email', property: '$email' },
  ],
  lookback_days: 90,
}

const MATCH_FIELDS: readonly LeadMatchField[] = ['phone', 'email', 'app_user_id']

/** A stored config, including the older single lead_field / property form. */
export function normalizeMixpanel(raw: Record<string, unknown> | null | undefined): MixpanelConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const base = { ...DEFAULT_MIXPANEL, ...(r as Partial<MixpanelConfig>) }
  let match: MatchRule[] = Array.isArray(r.match)
    ? (r.match as MatchRule[]).filter((m) => m && MATCH_FIELDS.includes(m.field))
    : MATCH_FIELDS.includes(r.lead_field as LeadMatchField)
      ? [{ field: r.lead_field as LeadMatchField, property: typeof r.property === 'string' ? r.property : null }]
      : DEFAULT_MIXPANEL.match
  if (!match.length) match = DEFAULT_MIXPANEL.match
  const out: MixpanelConfig = {
    region: base.region,
    project_id: base.project_id,
    username: base.username,
    match_mode: base.match_mode,
    match: match.map((m) => ({ field: m.field, property: base.match_mode === 'profile_property' ? m.property ?? null : null })),
    lookback_days: base.lookback_days,
  }
  return out
}

/** The profile properties used for matching. */
export function matchProperties(cfg: MixpanelConfig): string[] {
  return cfg.match_mode === 'profile_property' ? [...new Set(cfg.match.map((m) => m.property).filter((p): p is string => !!p))] : []
}

/** True when two configs find leads the same way (otherwise matching starts again). */
export function sameMatching(a: MixpanelConfig, b: MixpanelConfig): boolean {
  const key = (c: MixpanelConfig) => JSON.stringify([c.region, c.project_id, c.match_mode, c.match.map((m) => [m.field, m.property])])
  return key(a) === key(b)
}

export const SYNC_EVERY = [15, 30, 60, 180, 360, 1440] as const

/** Mixpanel API hosts per data residency region. */
export function mixpanelHosts(region: MixpanelRegion): { query: string; data: string } {
  if (region === 'eu') return { query: 'https://eu.mixpanel.com', data: 'https://data-eu.mixpanel.com' }
  if (region === 'in') return { query: 'https://in.mixpanel.com', data: 'https://data-in.mixpanel.com' }
  return { query: 'https://mixpanel.com', data: 'https://data.mixpanel.com' }
}

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s && s.length <= max ? s : null
}

/**
 * Check the Mixpanel form. `hasSecret` says a secret is already saved, so
 * leaving the secret box empty keeps it.
 */
export function cleanMixpanelInput(
  body: Record<string, unknown> | null,
  hasSecret: boolean,
): { config: MixpanelConfig; secret: string | null; enabled: boolean; sync_every_minutes: number } | { error: string } {
  if (!body) return { error: 'Invalid request.' }
  const region = body.region === 'eu' || body.region === 'in' ? body.region : body.region === 'us' || body.region === undefined ? 'us' : null
  if (!region) return { error: 'Choose a data region.' }
  const project_id = str(body.project_id, 30)
  if (!project_id || !/^\d+$/.test(project_id)) return { error: 'The project id is a number (Mixpanel → Project settings).' }
  const username = str(body.username, 200)
  if (!username) return { error: 'Enter the service account username.' }
  const secret = typeof body.secret === 'string' && body.secret.trim() ? body.secret.trim() : null
  if (secret && secret.length > 200) return { error: 'The secret is too long.' }
  if (!secret && !hasSecret) return { error: 'Enter the service account secret.' }
  const match_mode: MatchMode | null = body.match_mode === 'distinct_id' ? 'distinct_id' : body.match_mode === 'profile_property' ? 'profile_property' : null
  if (!match_mode) return { error: 'Choose how leads are matched.' }
  // `match`: [{ field, property }], or the older single lead_field + property.
  const rawRules: unknown[] = Array.isArray(body.match)
    ? body.match
    : body.lead_field !== undefined
      ? [{ field: body.lead_field, property: body.property }]
      : []
  const match: MatchRule[] = []
  for (const r of rawRules) {
    const rule = (r ?? {}) as Record<string, unknown>
    const field = MATCH_FIELDS.includes(rule.field as LeadMatchField) ? (rule.field as LeadMatchField) : null
    if (!field) return { error: 'Choose which lead value is matched.' }
    if (match.some((m) => m.field === field)) continue
    let property: string | null = null
    if (match_mode === 'profile_property') {
      if (field === 'app_user_id') return { error: 'Match the app user id by user id (distinct_id), not a profile property.' }
      property = str(rule.property, 200)
      if (!property) return { error: field === 'email' ? 'Enter the Mixpanel profile property for email, for example $email.' : 'Enter the Mixpanel profile property for phone, for example $phone.' }
    }
    match.push({ field, property })
  }
  if (!match.length) return { error: 'Choose at least one lead value to match: phone, email or both.' }
  const lookback = Number(body.lookback_days ?? 90)
  if (!Number.isInteger(lookback) || lookback < 1 || lookback > 365) return { error: 'Read back between 1 and 365 days.' }
  const every = Number(body.sync_every_minutes ?? 60)
  if (!(SYNC_EVERY as readonly number[]).includes(every)) return { error: 'Invalid sync interval.' }
  return {
    config: { region, project_id, username, match_mode, match, lookback_days: lookback },
    secret,
    enabled: body.enabled !== false,
    sync_every_minutes: every,
  }
}

// ------------------------------------------------------------
// Matching leads to app users
// ------------------------------------------------------------

export interface MatchLead {
  id: string
  phone: string | null
  email: string | null
  app_user_id: string | null
}

/** The key a value is compared by, for the chosen lead field. */
export function matchKey(field: LeadMatchField, value: unknown, country: CountryCode | null): string | null {
  if (value === null || value === undefined) return null
  const s = String(value).trim()
  if (!s) return null
  if (field === 'email') return emailKey(s)
  if (field === 'phone') {
    const k = phoneKey(s, country)
    return k && k.length >= 6 ? k : null
  }
  return s.toLowerCase()
}

/** The lead's value written every way an app may have stored it (for a Mixpanel query). */
export function matchValues(field: LeadMatchField, lead: MatchLead, country: CountryCode | null): string[] {
  if (field === 'email') return lead.email ? [...new Set([lead.email.trim(), emailKey(lead.email)].filter(Boolean) as string[])] : []
  if (field === 'app_user_id') return lead.app_user_id?.trim() ? [lead.app_user_id.trim()] : []
  if (!lead.phone) return []
  const out = new Set<string>(phoneLookupKeys(lead.phone, country))
  const e164 = readPhone(lead.phone, country).e164
  if (e164) out.add(e164)
  return [...out]
}

/** Map of match key → lead id. A key shared by two leads maps to neither. */
export function leadKeyMap(field: LeadMatchField, leads: MatchLead[], country: CountryCode | null): Map<string, string> {
  const map = new Map<string, string>()
  const clash = new Set<string>()
  for (const l of leads) {
    const k = matchKey(field, l[field], country)
    if (!k) continue
    if (map.has(k) && map.get(k) !== l.id) clash.add(k)
    else map.set(k, l.id)
  }
  for (const k of clash) map.delete(k)
  return map
}

function quote(v: string): string {
  return JSON.stringify(v)
}

/** A Mixpanel `where` expression: the property equals any of the values. */
export function engageWhere(property: string, values: string[]): string {
  const prop = `properties[${quote(property)}]`
  return values.map((v) => `${prop} == ${quote(v)}`).join(' or ')
}

/** Several properties at once: (phone == a or ...) or (email == x or ...). */
export function engageWhereAny(groups: { property: string; values: string[] }[]): string {
  const parts = groups.filter((g) => g.values.length).map((g) => engageWhere(g.property, g.values))
  return parts.length > 1 ? parts.map((p) => `(${p})`).join(' or ') : parts[0] ?? ''
}

// ------------------------------------------------------------
// Events
// ------------------------------------------------------------

export interface AppEvent {
  external_id: string
  name: string
  occurred_at: string
  distinct_ids: string[]
  properties: Record<string, unknown>
  /** When Mixpanel processed it (real UTC ms), if sent. */
  processed_ms?: number | null
}

const KEEP_PROPS = 80
const SKIP_PROPS = new Set(['time', 'distinct_id', '$insert_id', 'mp_lib', 'mp_processing_time_ms', '$mp_api_endpoint', '$mp_api_timestamp_ms', '$lib_version', 'mp_sent_by_lib_version', '$distinct_id_before_identity', '$mp_replay_id'])

/** Keep a small, flat copy of event properties (no Mixpanel $ internals). */
function slimProps(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(p)) {
    if (Object.keys(out).length >= KEEP_PROPS) break
    if (SKIP_PROPS.has(k)) continue
    if (v === null || typeof v === 'number' || typeof v === 'boolean') out[k] = v
    else if (typeof v === 'string') out[k] = v.slice(0, 300)
  }
  return out
}

/** One line of Mixpanel's raw export (JSON per line) → an event, or null. */
export function parseExportLine(line: string): AppEvent | null {
  const s = line.trim()
  if (!s) return null
  let row: { event?: unknown; properties?: Record<string, unknown> }
  try {
    row = JSON.parse(s)
  } catch {
    return null
  }
  const name = typeof row.event === 'string' ? row.event : null
  const p = row.properties ?? {}
  const time = typeof p.time === 'number' ? p.time : Number(p.time)
  if (!name || !Number.isFinite(time) || time <= 0) return null
  // Export times are seconds; newer projects may send milliseconds.
  const ms = time > 1e12 ? time : time * 1000
  const ids = [p.distinct_id, p.$user_id].filter((v): v is string | number => typeof v === 'string' || typeof v === 'number').map(String)
  if (!ids.length) return null
  const insert = typeof p.$insert_id === 'string' && p.$insert_id ? p.$insert_id : `${name}|${ms}|${ids[0]}`
  const processed = Number(p.mp_processing_time_ms)
  return { external_id: insert.slice(0, 300), name: name.slice(0, 200), occurred_at: new Date(ms).toISOString(), distinct_ids: [...new Set(ids)], properties: slimProps(p), processed_ms: Number.isFinite(processed) && processed > 0 ? processed : null }
}

/** yyyy-mm-dd in UTC. */
export function ymd(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** The next window of days to export: from the cursor (or lookback) up to 7 days, never past today. */
export function exportWindow(cursor: string | null, lookbackDays: number, now: Date, days = 7): { from: string; to: string; next: string } {
  const today = ymd(now)
  const start = cursor ? new Date(`${cursor}T00:00:00Z`) : new Date(now.getTime() - lookbackDays * 86_400_000)
  // Always re-read yesterday: late events and the project's time zone.
  const yesterday = new Date(`${today}T00:00:00Z`).getTime() - 86_400_000
  const from = new Date(Math.min(start.getTime(), yesterday))
  const end = new Date(Math.min(from.getTime() + (Math.max(1, days) - 1) * 86_400_000, new Date(`${today}T00:00:00Z`).getTime()))
  const to = ymd(end)
  // The cursor moves to the day after `to`, but never beyond today (so today is read again next time).
  const nextDay = new Date(end.getTime() + 86_400_000)
  const next = to >= today ? today : ymd(nextDay)
  return { from: ymd(from), to, next }
}

// ------------------------------------------------------------
// Activity fields
// ------------------------------------------------------------

export type FieldKind = 'happened' | 'count' | 'first_time' | 'last_time' | 'event_property' | 'profile_property'
export const FIELD_KINDS: readonly FieldKind[] = ['happened', 'count', 'first_time', 'last_time', 'event_property', 'profile_property']

export interface ActivityField {
  id: string
  label: string
  kind: FieldKind
  event_name: string | null
  property: string | null
  lookback_days: number | null
  enabled: boolean
}

export interface FieldValue {
  value_bool: boolean | null
  value_num: number | null
  value_time: string | null
  value_text: string | null
}

const EMPTY: FieldValue = { value_bool: null, value_num: null, value_time: null, value_text: null }

export function cleanFieldInput(body: Record<string, unknown> | null): { field: Omit<ActivityField, 'id'> } | { error: string } {
  if (!body) return { error: 'Invalid request.' }
  const label = str(body.label, 60)
  if (!label) return { error: 'Give the field a name (up to 60 characters).' }
  const kind = FIELD_KINDS.includes(body.kind as FieldKind) ? (body.kind as FieldKind) : null
  if (!kind) return { error: 'Choose what the field shows.' }
  const event_name = kind === 'profile_property' ? null : str(body.event_name, 200)
  if (kind !== 'profile_property' && !event_name) return { error: 'Enter the event name, exactly as in Mixpanel.' }
  const property = kind === 'event_property' || kind === 'profile_property' ? str(body.property, 200) : null
  if ((kind === 'event_property' || kind === 'profile_property') && !property) return { error: 'Enter the property name.' }
  let lookback_days: number | null = null
  if (body.lookback_days !== undefined && body.lookback_days !== null && body.lookback_days !== '') {
    const n = Number(body.lookback_days)
    if (!Number.isInteger(n) || n < 1 || n > 3650) return { error: 'Count the last 1 to 3650 days, or leave it empty for all.' }
    lookback_days = n
  }
  return { field: { label, kind, event_name, property, lookback_days: kind === 'profile_property' ? null : lookback_days, enabled: body.enabled !== false } }
}

export interface StoredEvent {
  name: string
  occurred_at: string
  properties: Record<string, unknown>
}

function textOf(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'string') return v.slice(0, 1000)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  try {
    return JSON.stringify(v).slice(0, 1000)
  } catch {
    return null
  }
}

/** A property that looks like a date becomes a time; a number stays a number. */
function typedValue(v: unknown): FieldValue {
  if (typeof v === 'number' && Number.isFinite(v)) return { ...EMPTY, value_num: v, value_text: String(v) }
  if (typeof v === 'boolean') return { ...EMPTY, value_bool: v, value_text: String(v) }
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v.trim())) {
    const t = Date.parse(v.trim())
    if (Number.isFinite(t)) return { ...EMPTY, value_time: new Date(t).toISOString(), value_text: v.trim() }
  }
  const text = textOf(v)
  return text === null ? EMPTY : { ...EMPTY, value_text: text }
}

/** One field's value from a lead's events and profile. */
export function computeField(field: ActivityField, events: StoredEvent[], profile: Record<string, unknown>, now: Date): FieldValue {
  if (field.kind === 'profile_property') return field.property ? typedValue(profile[field.property]) : EMPTY
  const since = field.lookback_days ? now.getTime() - field.lookback_days * 86_400_000 : -Infinity
  const hits = events
    .filter((e) => e.name === field.event_name && Date.parse(e.occurred_at) >= since)
    .sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at))
  switch (field.kind) {
    case 'happened':
      return { ...EMPTY, value_bool: hits.length > 0 }
    case 'count':
      return { ...EMPTY, value_num: hits.length }
    case 'first_time':
      return hits.length ? { ...EMPTY, value_time: hits[0].occurred_at } : EMPTY
    case 'last_time':
      return hits.length ? { ...EMPTY, value_time: hits[hits.length - 1].occurred_at } : EMPTY
    case 'event_property': {
      for (let i = hits.length - 1; i >= 0; i--) {
        const v = field.property ? hits[i].properties[field.property] : undefined
        if (v !== undefined && v !== null && v !== '') return typedValue(v)
      }
      return EMPTY
    }
  }
}

export function computeActivity(fields: ActivityField[], events: StoredEvent[], profile: Record<string, unknown>, now: Date): Map<string, FieldValue> {
  const out = new Map<string, FieldValue>()
  for (const f of fields) if (f.enabled) out.set(f.id, computeField(f, events, profile, now))
  return out
}

/** The event names the fields need. */
export function neededEvents(fields: ActivityField[]): string[] {
  return [...new Set(fields.filter((f) => f.enabled && f.event_name).map((f) => f.event_name as string))].sort()
}

/** The profile properties the fields need (plus the match properties). */
export function neededProfileProps(fields: ActivityField[], matchProps: string | string[] | null): string[] {
  const set = new Set(fields.filter((f) => f.enabled && f.kind === 'profile_property' && f.property).map((f) => f.property as string))
  for (const p of Array.isArray(matchProps) ? matchProps : matchProps ? [matchProps] : []) set.add(p)
  return [...set].sort()
}

// ------------------------------------------------------------
// Generic webhook
// ------------------------------------------------------------

export interface WebhookPayload {
  lead: { phone: string | null; email: string | null; app_user_id: string | null }
  events: { id: string; name: string; time: string; properties: Record<string, unknown> }[]
  profile: Record<string, unknown>
}

/** Check a webhook body: who it is about, and up to 100 events and 50 profile values. */
export function cleanWebhookPayload(body: unknown): { payload: WebhookPayload } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Send a JSON object.' }
  const b = body as Record<string, unknown>
  const who = (b.lead && typeof b.lead === 'object' ? b.lead : {}) as Record<string, unknown>
  const lead = {
    phone: str(who.phone, 40),
    email: str(who.email, 200),
    app_user_id: str(who.app_user_id, 200),
  }
  if (!lead.phone && !lead.email && !lead.app_user_id) return { error: 'lead needs phone, email or app_user_id.' }
  const rawEvents = Array.isArray(b.events) ? b.events : []
  if (rawEvents.length > 100) return { error: 'Send at most 100 events at a time.' }
  const events: WebhookPayload['events'] = []
  for (const [i, e] of rawEvents.entries()) {
    if (!e || typeof e !== 'object') return { error: `events[${i}] is not an object.` }
    const ev = e as Record<string, unknown>
    const name = str(ev.name, 200)
    if (!name) return { error: `events[${i}].name is missing.` }
    const t = typeof ev.time === 'number' ? (ev.time > 1e12 ? ev.time : ev.time * 1000) : typeof ev.time === 'string' ? Date.parse(ev.time) : Date.now()
    if (!Number.isFinite(t)) return { error: `events[${i}].time is not a date.` }
    const time = new Date(t).toISOString()
    const props = ev.properties && typeof ev.properties === 'object' ? slimProps(ev.properties as Record<string, unknown>) : {}
    const id = str(ev.id, 200) ?? `${name}|${time}`
    events.push({ id, name, time, properties: props })
  }
  const profile = b.profile && typeof b.profile === 'object' ? slimProps(b.profile as Record<string, unknown>) : {}
  if (!events.length && !Object.keys(profile).length) return { error: 'Send events or profile values.' }
  return { payload: { lead, events, profile } }
}

/** Short, safe error text for the settings screen. */
/** An HTML error page (from the network in front of a service) → its title and error code. */
export function htmlErrorText(html: string): string | null {
  if (!/^\s*<(!doctype|html)/i.test(html)) return null
  const pick = (re: RegExp) => html.match(re)?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() ?? ''
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const code = pick(/(?:Error code|error-code)[^0-9]{0,40}(\d{3,4})/i)
  const ray = pick(/Ray ID:?\s*(?:<[^>]+>\s*)*([0-9a-f]{8,})/i)
  return ['Blocked by the network in front of the service', title && `"${title}"`, code && `(error ${code})`, ray && `ray ${ray}`].filter(Boolean).join(' ')
}

export function syncErrorText(err: unknown): string {
  // Database errors arrive as plain objects ({ message, details, code }), not Error.
  const o = err as { message?: unknown; details?: unknown; code?: unknown } | null
  const raw = err instanceof Error ? err.message : o && typeof o === 'object' && typeof o.message === 'string' ? o.message : null
  const html = raw ? htmlErrorText(raw) : null
  if (html) return html.slice(0, 300)
  const s =
    err instanceof Error
      ? err.message
      : o && typeof o === 'object' && typeof o.message === 'string'
        ? [o.message, typeof o.details === 'string' ? o.details : '', typeof o.code === 'string' ? `(${o.code})` : ''].filter(Boolean).join(' ')
        : String(err)
  return s.replace(/\s+/g, ' ').slice(0, 300)
}

/** A readable label from a property name: "$first_name" → "First name", "planTier" → "Plan tier". */
export function propertyLabel(name: string): string {
  const s = name
    .replace(/^\$+/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_.\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const label = s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : name
  return label.slice(0, 60)
}
