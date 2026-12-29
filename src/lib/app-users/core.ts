/** App users: pure rules (config, mapping profiles / rows / events, query checks, address checks). */

export const MAX_ROWS = 5000
export const MAX_EVENTS_PICKED = 50
const MAX_PROPS = 40
const MAX_VALUE = 500

// ------------------------------------------------------------
// Mixpanel: what to pull for the App users menu
// ------------------------------------------------------------

export type DurationUnit = 'seconds' | 'minutes' | 'milliseconds'

export interface MixpanelAppConfig {
  enabled: boolean
  events: string[]
  name_property: string
  email_property: string
  phone_property: string
  created_property: string
  duration_property: string
  duration_unit: DurationUnit
  recording_property: string
  transcript_property: string
  lookback_days: number
  /** Mixpanel project time zone (IANA). Times without a zone, like $last_seen, are in it. '' = from the account's country. */
  timezone: string
  /** 'all': keep every event except skip_events; 'picked': only `events`. */
  events_mode: 'all' | 'picked'
  skip_events: string[]
  /** Where the sign-up time comes from; with events, the earliest of signup_events wins. */
  signup_source: 'property' | 'events' | 'both'
  signup_events: string[]
  /** Days of events kept in the CRM. */
  keep_days: number
}

/** Busy, low-value events left out when keeping all events (editable). */
export const DEFAULT_SKIP_EVENTS = ['$identify', '$ae_session', '$ae_crashed', '$mp_web_page_view', 'Open Page', 'Sign In Pageview', 'Sign Up Pageview', 'Mic Toggled', 'Webinar Scrolled', '$session_start', '$session_end']
export const DEFAULT_SIGNUP_EVENTS = ['Sign up completed', 'Account created']

export const MIXPANEL_APP_DEFAULTS: MixpanelAppConfig = {
  enabled: false,
  events: [],
  name_property: '$name',
  email_property: '$email',
  phone_property: '$phone',
  created_property: '$created',
  duration_property: '',
  duration_unit: 'seconds',
  recording_property: '',
  transcript_property: '',
  lookback_days: 30,
  timezone: '',
  events_mode: 'all',
  skip_events: DEFAULT_SKIP_EVENTS,
  signup_source: 'both',
  signup_events: DEFAULT_SIGNUP_EVENTS,
  keep_days: 180,
}

const prop = (v: unknown, fallback: string) => (typeof v === 'string' ? v.trim().slice(0, 100) : fallback)

export function normalizeMixpanelApp(raw: Record<string, unknown> | null | undefined): MixpanelAppConfig {
  const r = raw ?? {}
  const events = Array.isArray(r.events) ? [...new Set(r.events.filter((e): e is string => typeof e === 'string').map((e) => e.trim()).filter(Boolean).map((e) => e.slice(0, 200)))].slice(0, MAX_EVENTS_PICKED) : []
  const lookback = Number(r.lookback_days)
  return {
    enabled: r.enabled === true,
    events,
    name_property: prop(r.name_property, MIXPANEL_APP_DEFAULTS.name_property),
    email_property: prop(r.email_property, MIXPANEL_APP_DEFAULTS.email_property),
    phone_property: prop(r.phone_property, MIXPANEL_APP_DEFAULTS.phone_property),
    created_property: prop(r.created_property, MIXPANEL_APP_DEFAULTS.created_property),
    duration_property: prop(r.duration_property, ''),
    duration_unit: r.duration_unit === 'minutes' || r.duration_unit === 'milliseconds' ? r.duration_unit : 'seconds',
    recording_property: prop(r.recording_property, ''),
    transcript_property: prop(r.transcript_property, ''),
    lookback_days: Number.isInteger(lookback) && lookback >= 1 && lookback <= 365 ? lookback : 30,
    timezone: typeof r.timezone === 'string' && isTimeZone(r.timezone.trim()) ? r.timezone.trim() : '',
    events_mode: r.events_mode === 'picked' ? 'picked' : 'all',
    skip_events: Array.isArray(r.skip_events) ? names(r.skip_events, 100) : DEFAULT_SKIP_EVENTS,
    signup_source: r.signup_source === 'property' || r.signup_source === 'events' ? r.signup_source : 'both',
    signup_events: Array.isArray(r.signup_events) ? names(r.signup_events, 10) : DEFAULT_SIGNUP_EVENTS,
    keep_days: Number.isInteger(Number(r.keep_days)) && Number(r.keep_days) >= 30 && Number(r.keep_days) <= 400 ? Number(r.keep_days) : 180,
  }
}

function names(v: unknown[], max: number): string[] {
  return [...new Set(v.filter((e): e is string => typeof e === 'string').map((e) => e.trim().slice(0, 200)).filter(Boolean))].slice(0, max)
}

// ------------------------------------------------------------
// Time zones (Mixpanel profile times have none)
// ------------------------------------------------------------

export function isTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** How far `tz` is ahead of UTC at that moment, in ms (Asia/Dhaka: +6h). */
export function tzOffsetMs(tz: string, utcMs: number): number {
  if (!tz || tz === 'UTC') return 0
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs))
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/** "2026-12-29T15:31:00" read as a wall-clock time in `tz` → the real moment (ms). */
export function zonedToUtc(wallMs: number, tz: string): number {
  let t = wallMs - tzOffsetMs(tz, wallMs)
  t = wallMs - tzOffsetMs(tz, t)
  return t
}

/** The zone to read Mixpanel times in: the setting, else the account's country, else UTC. */
export function mixpanelZone(cfg: Pick<MixpanelAppConfig, 'timezone'>, country: string | null): string {
  if (cfg.timezone) return cfg.timezone
  return (country && COUNTRY_ZONE[country]) || 'UTC'
}
const COUNTRY_ZONE: Record<string, string> = { BD: 'Asia/Dhaka', IN: 'Asia/Kolkata', PK: 'Asia/Karachi', US: 'America/New_York', GB: 'Europe/London', AE: 'Asia/Dubai', SG: 'Asia/Singapore', MY: 'Asia/Kuala_Lumpur', BR: 'America/Sao_Paulo', ES: 'Europe/Madrid', PT: 'Europe/Lisbon', KR: 'Asia/Seoul' }

/**
 * Old Mixpanel projects export event times shifted into the project's zone. Compare each event's time with when
 * Mixpanel processed it (always real time): if most are about one zone offset ahead, return that offset to take off.
 */
export function exportShiftMs(samples: { timeMs: number; processedMs: number | null }[], tz: string): number {
  const diffs = samples.filter((s) => s.processedMs).map((s) => s.timeMs - (s.processedMs as number)).sort((a, b) => a - b)
  if (diffs.length < 5) return 0
  const median = diffs[Math.floor(diffs.length / 2)]
  const off = tzOffsetMs(tz, samples[0].timeMs)
  return off !== 0 && Math.abs(median - off) < 45 * 60_000 ? off : 0
}

// ------------------------------------------------------------
// Your database
// ------------------------------------------------------------

export type Engine = 'postgres' | 'mysql'
export type SslMode = 'require' | 'verify' | 'off'

export interface DatabaseConfig {
  engine: Engine
  ssl: SslMode
  accounts_query: string
  events_query: string
  lookback_days: number
}

export interface ConnectionParts {
  host: string
  port: number
  user: string
  password: string
  database: string
}

/** postgres://user:pass@host:5432/db or mysql://user:pass@host:3306/db */
export function parseConnectionUrl(url: unknown, engine: Engine): ConnectionParts | { error: string } {
  if (typeof url !== 'string' || url.length > 1000) return { error: 'Enter the connection address.' }
  let u: URL
  try {
    u = new URL(url.trim())
  } catch {
    return { error: 'The connection address is not valid.' }
  }
  const ok = engine === 'postgres' ? ['postgres:', 'postgresql:'] : ['mysql:']
  if (!ok.includes(u.protocol)) return { error: engine === 'postgres' ? 'A Postgres address starts with postgres://' : 'A MySQL address starts with mysql://' }
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''))
  if (!u.hostname || !u.username || !database) return { error: 'The address needs a user, a host and a database name.' }
  const port = u.port ? Number(u.port) : engine === 'postgres' ? 5432 : 3306
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: 'Invalid port.' }
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database }
}

/**
 * One SELECT (or WITH … SELECT), no other statements. `:since` is replaced
 * with the time the last sync reached. The CRM also runs it inside a
 * read-only transaction with a time limit, so this is a second guard.
 */
export function cleanQuery(sql: unknown, required: string[]): string | { error: string } {
  if (typeof sql !== 'string') return { error: 'Write the query.' }
  const q = sql.trim().replace(/;+\s*$/, '')
  if (!q) return { error: 'Write the query.' }
  if (q.length > 8000) return { error: 'The query is too long.' }
  if (!/^(select|with)\b/i.test(q)) return { error: 'The query must start with SELECT or WITH.' }
  if (q.includes(';')) return { error: 'Only one query, without semicolons inside.' }
  if (/\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|copy|call|lock|set|into\s+outfile|load_file|pg_sleep|sleep|benchmark)\b/i.test(q.replace(/'[^']*'/g, "''"))) {
    return { error: 'The query can only read data.' }
  }
  for (const col of required) if (!new RegExp(`\\b${col}\\b`, 'i').test(q)) return { error: `The query must return a column named ${col}.` }
  return q
}

export function cleanDatabaseInput(body: Record<string, unknown> | null): DatabaseConfig | { error: string } {
  const engine = body?.engine === 'mysql' ? 'mysql' : body?.engine === 'postgres' ? 'postgres' : null
  if (!engine) return { error: 'Pick Postgres or MySQL.' }
  const ssl: SslMode = body?.ssl === 'verify' || body?.ssl === 'off' ? body.ssl : 'require'
  const accounts = cleanQuery(body?.accounts_query, ['id'])
  if (typeof accounts !== 'string') return { error: `Accounts query: ${accounts.error}` }
  let events = ''
  if (typeof body?.events_query === 'string' && body.events_query.trim()) {
    const e = cleanQuery(body.events_query, ['user_id', 'name', 'occurred_at'])
    if (typeof e !== 'string') return { error: `Events query: ${e.error}` }
    events = e
  }
  const lookback = Number(body?.lookback_days ?? 30)
  return { engine, ssl, accounts_query: accounts, events_query: events, lookback_days: Number.isInteger(lookback) && lookback >= 1 && lookback <= 365 ? lookback : 30 }
}

/** The column the accounts query is sorted and resumed by: updated_at, else created_at, else none (read in full each time). */
export function accountsTimeColumn(sql: string): 'updated_at' | 'created_at' | null {
  if (/\bupdated_at\b/i.test(sql)) return 'updated_at'
  if (/\bcreated_at\b/i.test(sql)) return 'created_at'
  return null
}

/** Replace :since with the engine's placeholder. */
export function bindSince(sql: string, engine: Engine): { sql: string; count: number } {
  let count = 0
  const out = sql.replace(/:since\b/g, () => {
    count++
    return engine === 'postgres' ? '$1' : '?'
  })
  return { sql: out, count }
}

// ------------------------------------------------------------
// Shapes stored in the CRM
// ------------------------------------------------------------

export interface AppUserInput {
  external_id: string
  name: string | null
  email: string | null
  phone: string | null
  signed_up_at: string | null
  last_seen_at: string | null
  properties: Record<string, unknown>
}

export interface AppEventInput {
  user_external_id: string
  external_id: string
  name: string
  occurred_at: string
  duration_seconds: number | null
  recording_url: string | null
  transcript: string | null
  properties: Record<string, unknown>
}

/** A date from a Date, an ISO string, or seconds / milliseconds since 1970. */
/** A time from Mixpanel or a database. A text time with no zone ("2026-12-29T15:31:00") is read in `tz` (default UTC). */
export function toIso(v: unknown, tz = 'UTC'): string | null {
  if (v === null || v === undefined || v === '') return null
  let d: Date
  if (v instanceof Date) d = v
  else if (typeof v === 'number' || (typeof v === 'string' && /^\d{9,13}(\.\d+)?$/.test(v.trim()))) {
    const n = Number(v)
    d = new Date(n < 1e11 ? n * 1000 : n)
  } else if (typeof v === 'string') {
    const s = v.trim()
    const naive = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)
    d = naive ? new Date(zonedToUtc(Date.parse(`${s.replace(' ', 'T')}Z`), tz)) : new Date(s)
  } else return null
  const t = d.getTime()
  if (!Number.isFinite(t) || t < Date.UTC(1990, 0, 1) || t > Date.now() + 366 * 86_400_000) return null
  return d.toISOString()
}

const text = (v: unknown, max: number): string | null => {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  return s ? s.slice(0, max) : null
}

function simple(v: unknown): unknown {
  if (v === null || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'bigint') return Number(v)
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : null
  if (typeof v === 'string') return v.slice(0, MAX_VALUE)
  if (Array.isArray(v)) return v.slice(0, 10).map((x) => (typeof x === 'object' && x !== null ? null : simple(x)))
  return null
}

/** A small, flat copy of extra properties for the side panel. */
export function slimProperties(p: Record<string, unknown>, skip: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  let n = 0
  for (const [k, v] of Object.entries(p)) {
    if (n >= MAX_PROPS) break
    if (skip.has(k) || k.length > 100) continue
    if (k.startsWith('$') && !['$city', '$region', '$country_code', '$os', '$browser', '$timezone'].includes(k)) continue
    if (typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date)) continue
    const s = simple(v)
    if (s === null || s === undefined || s === '') continue
    out[k] = s
    n++
  }
  return out
}

export function profileToAppUser(p: { distinct_id: string; properties: Record<string, unknown> }, cfg: MixpanelAppConfig, tz = 'UTC'): AppUserInput {
  const pr = p.properties
  const first = text(pr.$first_name, 100)
  const last = text(pr.$last_name, 100)
  const name = text(pr[cfg.name_property], 200) ?? ([first, last].filter(Boolean).join(' ') || null)
  const used = new Set([cfg.name_property, cfg.email_property, cfg.phone_property, cfg.created_property, '$first_name', '$last_name', '$last_seen'])
  return {
    external_id: p.distinct_id.slice(0, 200),
    name,
    email: text(pr[cfg.email_property], 320)?.toLowerCase() ?? null,
    phone: text(pr[cfg.phone_property], 40),
    signed_up_at: cfg.signup_source === 'events' ? null : toIso(pr[cfg.created_property], tz),
    last_seen_at: toIso(pr.$last_seen, tz),
    properties: slimProperties(pr, used),
  }
}

const USER_COLUMNS = new Set(['id', 'name', 'email', 'phone', 'created_at', 'last_seen_at', 'updated_at'])

export function rowToAppUser(row: Record<string, unknown>): AppUserInput | null {
  const id = text(row.id, 200)
  if (!id) return null
  return {
    external_id: id,
    name: text(row.name, 200),
    email: text(row.email, 320)?.toLowerCase() ?? null,
    phone: text(row.phone, 40),
    signed_up_at: toIso(row.created_at),
    last_seen_at: toIso(row.last_seen_at),
    properties: slimProperties(row, USER_COLUMNS),
  }
}

/** The newest time among the columns that say a row changed (for the next :since). */
export function rowTime(row: Record<string, unknown>, columns: string[]): string | null {
  let best: string | null = null
  for (const c of columns) {
    const t = toIso(row[c])
    if (t && (!best || t > best)) best = t
  }
  return best
}

function duration(v: unknown, unit: DurationUnit): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  if (!Number.isFinite(n) || n < 0) return null
  const s = unit === 'minutes' ? n * 60 : unit === 'milliseconds' ? n / 1000 : n
  return s > 1e9 ? null : Math.round(s * 100) / 100
}

const https = (v: unknown): string | null => {
  const s = text(v, 2000)
  return s && /^https:\/\/[^\s]+$/i.test(s) ? s : null
}

/** A stable id for an event row that has none. */
export function eventKey(parts: string[]): string {
  let h = 2166136261
  const s = parts.join('\u0001')
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0
  return `h${h.toString(36)}${s.length.toString(36)}`
}

export function mixpanelEventToApp(
  e: { external_id: string; name: string; occurred_at: string; distinct_ids: string[]; properties: Record<string, unknown> },
  userExternalId: string,
  cfg: MixpanelAppConfig,
): AppEventInput {
  const used = new Set([cfg.duration_property, cfg.recording_property, cfg.transcript_property].filter(Boolean))
  return {
    user_external_id: userExternalId,
    external_id: e.external_id.slice(0, 200),
    name: e.name.slice(0, 200),
    occurred_at: e.occurred_at,
    duration_seconds: cfg.duration_property ? duration(e.properties[cfg.duration_property], cfg.duration_unit) : null,
    recording_url: cfg.recording_property ? https(e.properties[cfg.recording_property]) : null,
    transcript: cfg.transcript_property ? text(e.properties[cfg.transcript_property], 200_000) : null,
    properties: eventProperties(e.properties, used),
  }
}

/** Stored event properties stay well under the database's 20 KB limit per event. */
const EVENT_PROPS_BYTES = 15_000

/** Every event property (flat values, up to 80, ~15 KB in all), so any of them can be searched. */
export function eventProperties(p: Record<string, unknown>, skip: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  let n = 0
  let bytes = 2
  for (const [k, v] of Object.entries(p)) {
    if (n >= 80) break
    if (skip.has(k) || k.length > 100) continue
    let s = simple(v)
    if (s === null || s === undefined || s === '') continue
    if (typeof s === 'string') s = s.slice(0, 300)
    const size = new TextEncoder().encode(JSON.stringify(k) + JSON.stringify(s)).length + 2
    if (bytes + size > EVENT_PROPS_BYTES) continue
    out[k] = s
    bytes += size
    n++
  }
  return out
}

const EVENT_COLUMNS = new Set(['id', 'user_id', 'name', 'occurred_at', 'duration_seconds', 'recording_url', 'transcript'])

export function rowToAppEvent(row: Record<string, unknown>): AppEventInput | null {
  const user = text(row.user_id, 200)
  const name = text(row.name, 200)
  const at = toIso(row.occurred_at)
  if (!user || !name || !at) return null
  return {
    user_external_id: user,
    external_id: text(row.id, 200) ?? eventKey([user, name, at]),
    name,
    occurred_at: at,
    duration_seconds: duration(row.duration_seconds, 'seconds'),
    recording_url: https(row.recording_url),
    transcript: text(row.transcript, 200_000),
    properties: slimProperties(row, EVENT_COLUMNS),
  }
}

/** Mixpanel "where" for profiles seen since a time. */
export function seenSinceWhere(iso: string): string {
  return `properties["$last_seen"] >= datetime(${Math.floor(Date.parse(iso) / 1000)})`
}

// ------------------------------------------------------------
// The list
// ------------------------------------------------------------

export interface ListQuery {
  q: string
  source: 'mixpanel' | 'database' | null
  linked: 'yes' | 'no' | null
  signed: number | null
  active: number | null
  sort: 'signed_up' | 'last_seen' | 'name'
  page: number
}

export function parseListQuery(p: URLSearchParams): ListQuery {
  const days = (v: string | null) => {
    const n = Number(v)
    return [1, 7, 30, 90, 365].includes(n) ? n : null
  }
  const src = p.get('source')
  const linked = p.get('linked')
  const sort = p.get('sort')
  const page = Number(p.get('page'))
  return {
    q: (p.get('q') ?? '').replace(/[%,()*\\"]/g, ' ').trim().slice(0, 100),
    source: src === 'mixpanel' || src === 'database' ? src : null,
    linked: linked === 'yes' || linked === 'no' ? linked : null,
    signed: days(p.get('signed')),
    active: days(p.get('active')),
    sort: sort === 'signed_up' || sort === 'name' ? sort : 'last_seen',
    page: Number.isInteger(page) && page >= 0 && page < 1000 ? page : 0,
  }
}

// ------------------------------------------------------------
// Matching app users with leads
// ------------------------------------------------------------

export const MATCH_LEAD_FIELDS = ['phone', 'email', 'name', 'company', 'app_user_id'] as const
export type MatchLeadField = (typeof MATCH_LEAD_FIELDS)[number]
export interface MatchRule {
  /** App user property (from its profile details). */
  property: string
  /** Lead field it should equal. */
  field: MatchLeadField
}
export interface MatchConfig {
  app_id: boolean
  phone: boolean
  email: boolean
  name: boolean
  rules: MatchRule[]
}
export const MATCH_DEFAULTS: MatchConfig = { app_id: true, phone: true, email: true, name: true, rules: [] }

export function normalizeMatch(raw: unknown): MatchConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const flag = (k: keyof Omit<MatchConfig, 'rules'>) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : MATCH_DEFAULTS[k])
  const rules: MatchRule[] = []
  const seen = new Set<string>()
  for (const x of Array.isArray(r.rules) ? r.rules : []) {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
    const property = typeof o.property === 'string' ? o.property.trim().slice(0, 100) : ''
    const field = MATCH_LEAD_FIELDS.includes(o.field as MatchLeadField) ? (o.field as MatchLeadField) : null
    if (!property || !field || seen.has(`${property}|${field}`) || rules.length >= 10) continue
    seen.add(`${property}|${field}`)
    rules.push({ property, field })
  }
  return { app_id: flag('app_id'), phone: flag('phone'), email: flag('email'), name: flag('name'), rules }
}

/** "  Ana  María LIMA " → "ana maria lima"; null for one-word names (too common to match on). */
export function nameKey(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const s = String(v)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return s.split(' ').length >= 2 && s.length >= 4 ? s : null
}

/** Methods a config still allows; links made another way are undone. */
export function allowedMethods(cfg: MatchConfig): Set<string> {
  const out = new Set<string>(['manual'])
  for (const k of ['app_id', 'phone', 'email', 'name'] as const) if (cfg[k]) out.add(k)
  for (const r of cfg.rules) out.add(`rule:${r.property}`)
  return out
}
