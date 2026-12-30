/**
 * Filters for picking app users to email (Accounts created, App users, email automations).
 * `clean…` is pure; `loadAppUserAudience` reads the database (service role, account-scoped).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, midnightUtc } from '@/lib/accounts-created/core'
import { isTimeZone } from './core'

export interface AppUserFilter {
  /** Any field: name, email, phone, id, properties, event names and properties. */
  q?: string
  source?: 'mixpanel' | 'database'
  linked?: 'yes' | 'no'
  /** Signed up on or after / on or before these days (YYYY-MM-DD, in tz). */
  signed_from?: string
  signed_to?: string
  /** Signed up in the last N days. */
  signed_within?: number
  /** Seen in the last N days. */
  active_within?: number
  /** Not seen for at least N days. */
  inactive_for?: number
  /** Did this event (in the last event_within days, or ever). */
  event?: string
  event_within?: number
  /** Has not done this event (in the last no_event_within days, or ever). */
  no_event?: string
  no_event_within?: number
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const days = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n >= 1 && n <= 3650 ? Math.round(n) : undefined
}
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)

export function cleanAppUserFilter(raw: unknown): AppUserFilter {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const f: AppUserFilter = {
    q: text(r.q, 100),
    source: r.source === 'mixpanel' || r.source === 'database' ? r.source : undefined,
    linked: r.linked === 'yes' || r.linked === 'no' ? r.linked : undefined,
    signed_from: typeof r.signed_from === 'string' && DAY_RE.test(r.signed_from) ? r.signed_from : undefined,
    signed_to: typeof r.signed_to === 'string' && DAY_RE.test(r.signed_to) ? r.signed_to : undefined,
    signed_within: days(r.signed_within),
    active_within: days(r.active_within),
    inactive_for: days(r.inactive_for),
    event: text(r.event, 200),
    event_within: days(r.event_within),
    no_event: text(r.no_event, 200),
    no_event_within: days(r.no_event_within),
  }
  for (const k of Object.keys(f) as (keyof AppUserFilter)[]) if (f[k] === undefined) delete f[k]
  return f
}

export interface AudienceAppUser {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  lead_id: string | null
}

/** App user ids that did (or didn't) an event, for the filter. Capped to keep queries small. */
async function idsWithEvent(db: SupabaseClient, accountId: string, name: string, withinDays: number | undefined, now: number): Promise<Set<string>> {
  const out = new Set<string>()
  for (let from = 0; from < 100_000; from += 1000) {
    let q = db.from('app_user_events').select('app_user_id').eq('account_id', accountId).eq('name', name)
    if (withinDays) q = q.gte('occurred_at', new Date(now - withinDays * 86_400_000).toISOString())
    const { data, error } = await q.order('id').range(from, from + 999)
    if (error) throw error
    for (const r of data ?? []) out.add(r.app_user_id as string)
    if (!data || data.length < 1000) break
  }
  return out
}

/**
 * The app users a filter (or a list of picked ids) matches, newest sign-ups first, up to `cap`.
 * `total` is the full count, so callers can say "too many".
 */
export async function loadAppUserAudience(
  db: SupabaseClient,
  accountId: string,
  opts: { filter?: AppUserFilter; ids?: string[]; tz?: string; cap: number; now?: number },
): Promise<{ users: AudienceAppUser[]; total: number }> {
  const now = opts.now ?? Date.now()
  const tz = opts.tz && isTimeZone(opts.tz) ? opts.tz : 'UTC'
  const f = opts.filter ?? {}
  const withEvent = f.event ? await idsWithEvent(db, accountId, f.event, f.event_within, now) : null
  const withoutEvent = f.no_event ? await idsWithEvent(db, accountId, f.no_event, f.no_event_within, now) : null
  if (withEvent && !withEvent.size) return { users: [], total: 0 }

  const users: AudienceAppUser[] = []
  let total = 0
  const ids = opts.ids ? [...new Set(opts.ids)] : null
  // Picked ids go in chunks; a filter pages through the table.
  const chunks = ids ? Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ids.slice(i * 200, i * 200 + 200)) : [null]
  for (const chunk of chunks) {
    for (let from = 0; ; from += 1000) {
      let q = db.from('app_users').select('id, name, email, phone, lead_id').eq('account_id', accountId)
      if (chunk) q = q.in('id', chunk)
      if (f.q) q = q.ilike('search_text', `%${f.q.toLowerCase()}%`)
      if (f.source) q = q.eq('source', f.source)
      if (f.linked === 'yes') q = q.not('lead_id', 'is', null)
      if (f.linked === 'no') q = q.is('lead_id', null)
      if (f.signed_from) q = q.gte('signed_up_at', midnightUtc(f.signed_from, tz))
      if (f.signed_to) q = q.lt('signed_up_at', midnightUtc(addDays(f.signed_to, 1), tz))
      if (f.signed_within) q = q.gte('signed_up_at', new Date(now - f.signed_within * 86_400_000).toISOString())
      if (f.active_within) q = q.gte('last_seen_at', new Date(now - f.active_within * 86_400_000).toISOString())
      if (f.inactive_for) q = q.lt('last_seen_at', new Date(now - f.inactive_for * 86_400_000).toISOString())
      const { data, error } = await q.order('signed_up_at', { ascending: false, nullsFirst: false }).order('id').range(from, from + 999)
      if (error) throw error
      for (const u of (data ?? []) as AudienceAppUser[]) {
        if (withEvent && !withEvent.has(u.id)) continue
        if (withoutEvent && withoutEvent.has(u.id)) continue
        total += 1
        if (users.length < opts.cap) users.push(u)
      }
      if (chunk || !data || data.length < 1000 || from > 200_000) break
    }
  }
  return { users, total }
}
