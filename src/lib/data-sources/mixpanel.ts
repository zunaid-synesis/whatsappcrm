// CC10: Mixpanel API client (service account). Server-only.
//
// Uses three Mixpanel APIs:
//  - Query API  /api/query/events/names   — event names (test + suggestions)
//  - Engage API /api/query/engage         — find users by profile property or id
//  - Raw export data.mixpanel.com/api/2.0/export — events, only the names the fields use
// Mixpanel allows about 60 query and 60 export calls an hour per project, so a
// sync makes at most a few calls.

import { mixpanelHosts, parseExportLine, type AppEvent, type MixpanelConfig } from './core'

const TIMEOUT_MS = 15_000
/** Stop reading an export after this many bytes; the next run continues from the cursor. */
const MAX_EXPORT_BYTES = 40 * 1024 * 1024

export class MixpanelError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'MixpanelError'
  }
}

function auth(cfg: MixpanelConfig, secret: string): string {
  return `Basic ${Buffer.from(`${cfg.username}:${secret}`).toString('base64')}`
}

async function fail(res: Response): Promise<never> {
  const body = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200)
  if (res.status === 401 || res.status === 403) {
    throw new MixpanelError('Mixpanel refused the service account. Check the username, secret, project id and that the account has access to this project.', res.status)
  }
  if (res.status === 429) throw new MixpanelError('Mixpanel rate limit reached; the next sync will continue.', 429)
  if (res.status === 400) throw new MixpanelError(`Mixpanel rejected the request: ${body || 'bad request'}`, 400)
  throw new MixpanelError(`Mixpanel error ${res.status}${body ? `: ${body}` : ''}`, res.status)
}

/** Event names in the project (also proves the connection works). */
export async function listEventNames(cfg: MixpanelConfig, secret: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const url = new URL('/api/query/events/names', mixpanelHosts(cfg.region).query)
  url.searchParams.set('project_id', cfg.project_id)
  url.searchParams.set('type', 'general')
  url.searchParams.set('limit', '255')
  const res = await fetcher(url, { headers: { Authorization: auth(cfg, secret), Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) await fail(res)
  const j = (await res.json()) as unknown
  return Array.isArray(j) ? j.filter((x): x is string => typeof x === 'string') : []
}

export interface MixpanelProfile {
  distinct_id: string
  properties: Record<string, unknown>
}

/** Users matching a `where` expression or a list of distinct ids (first page, up to 1000). */
export async function engage(
  cfg: MixpanelConfig,
  secret: string,
  q: { where?: string; distinct_ids?: string[]; output_properties: string[] },
  fetcher: typeof fetch = fetch,
): Promise<MixpanelProfile[]> {
  const url = new URL('/api/query/engage', mixpanelHosts(cfg.region).query)
  url.searchParams.set('project_id', cfg.project_id)
  const form = new URLSearchParams()
  if (q.where) form.set('where', q.where)
  if (q.distinct_ids) form.set('distinct_ids', JSON.stringify(q.distinct_ids))
  if (q.output_properties.length) form.set('output_properties', JSON.stringify(q.output_properties))
  const res = await fetcher(url, {
    method: 'POST',
    headers: { Authorization: auth(cfg, secret), Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) await fail(res)
  const j = (await res.json()) as { results?: { $distinct_id?: unknown; $properties?: Record<string, unknown> }[] }
  return (j.results ?? [])
    .filter((r) => typeof r.$distinct_id === 'string' || typeof r.$distinct_id === 'number')
    .map((r) => ({ distinct_id: String(r.$distinct_id), properties: r.$properties ?? {} }))
}

/**
 * Raw events between two days (inclusive, project time zone) for the given
 * event names. Calls `onEvent` per event; returns whether the whole export
 * was read (false when it stopped at the size cap).
 */
export async function exportEvents(
  cfg: MixpanelConfig,
  secret: string,
  q: { from: string; to: string; events?: string[] },
  onEvent: (e: AppEvent) => void,
  fetcher: typeof fetch = fetch,
): Promise<{ complete: boolean; lines: number }> {
  const url = new URL('/api/2.0/export', mixpanelHosts(cfg.region).data)
  url.searchParams.set('project_id', cfg.project_id)
  url.searchParams.set('from_date', q.from)
  url.searchParams.set('to_date', q.to)
  // No list = every event (CC15 follow-up: keep all events so any of them can be searched).
  if (q.events?.length) url.searchParams.set('event', JSON.stringify(q.events))
  const res = await fetcher(url, { headers: { Authorization: auth(cfg, secret), Accept: 'text/plain' }, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) await fail(res)
  if (!res.body) return { complete: true, lines: 0 }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let bytes = 0
  let lines = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl)
      buf = buf.slice(nl + 1)
      lines++
      const e = parseExportLine(line)
      if (e) onEvent(e)
    }
    if (bytes > MAX_EXPORT_BYTES) {
      await reader.cancel().catch(() => {})
      return { complete: false, lines }
    }
  }
  const last = parseExportLine(buf + decoder.decode())
  if (last) {
    lines++
    onEvent(last)
  }
  return { complete: true, lines }
}

export interface PropertyInfo {
  name: string
  /** How many of the sampled profiles have it. */
  count: number
  sample: string | null
}

/** The profile properties in the project, from one page of profiles (most common first). */
export async function sampleProfileProperties(cfg: MixpanelConfig, secret: string, fetcher: typeof fetch = fetch): Promise<{ sampled: number; properties: PropertyInfo[] }> {
  const profiles = await engage(cfg, secret, { output_properties: [] }, fetcher)
  const seen = new Map<string, PropertyInfo>()
  for (const p of profiles) {
    for (const [name, v] of Object.entries(p.properties)) {
      const cur = seen.get(name) ?? { name, count: 0, sample: null }
      cur.count++
      if (cur.sample === null && v !== null && v !== undefined && v !== '' && typeof v !== 'object') cur.sample = String(v).slice(0, 60)
      seen.set(name, cur)
    }
  }
  const properties = [...seen.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 200)
  return { sampled: profiles.length, properties }
}

/**
 * App users: one page (up to 1000) of all profiles, optionally only those
 * matching `where`. Pass back `session_id` and the next `page` to continue.
 */
export async function engagePage(
  cfg: MixpanelConfig,
  secret: string,
  q: { where?: string; page: number; session_id?: string | null },
  fetcher: typeof fetch = fetch,
): Promise<{ profiles: MixpanelProfile[]; page: number; session_id: string | null; page_size: number; total: number | null }> {
  const url = new URL('/api/query/engage', mixpanelHosts(cfg.region).query)
  url.searchParams.set('project_id', cfg.project_id)
  const form = new URLSearchParams()
  if (q.where) form.set('where', q.where)
  if (q.page > 0 && q.session_id) {
    form.set('page', String(q.page))
    form.set('session_id', q.session_id)
  }
  const res = await fetcher(url, {
    method: 'POST',
    headers: { Authorization: auth(cfg, secret), Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) await fail(res)
  const j = (await res.json()) as { results?: { $distinct_id?: unknown; $properties?: Record<string, unknown> }[]; page?: number; session_id?: string; page_size?: number; total?: number }
  const profiles = (j.results ?? [])
    .filter((r) => typeof r.$distinct_id === 'string' || typeof r.$distinct_id === 'number')
    .map((r) => ({ distinct_id: String(r.$distinct_id), properties: r.$properties ?? {} }))
  return { profiles, page: typeof j.page === 'number' ? j.page : q.page, session_id: j.session_id ?? null, page_size: j.page_size ?? 1000, total: typeof j.total === 'number' ? j.total : null }
}
