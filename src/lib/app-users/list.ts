/** App users list and one person's panel. Server-only. */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ListQuery } from './core'

export const PAGE = 50
const USER_COLUMNS = 'id, source, external_id, name, email, phone, signed_up_at, last_seen_at, lead_id, link_method, created_at'

export interface AppUserRow {
  id: string
  source: 'mixpanel' | 'database'
  external_id: string
  name: string | null
  email: string | null
  phone: string | null
  signed_up_at: string | null
  last_seen_at: string | null
  lead_id: string | null
  link_method: string | null
  created_at: string
}

export interface LeadBrief {
  id: string
  name: string | null
  contact_id: string | null
  owner_id: string | null
  owner_name: string | null
  stage: string | null
}

async function leadBriefs(db: SupabaseClient, accountId: string, ids: string[]): Promise<Map<string, LeadBrief>> {
  const out = new Map<string, LeadBrief>()
  if (!ids.length) return out
  const { data: leads } = await db.from('leads').select('id, name, contact_id, owner_id, stage_id').eq('account_id', accountId).in('id', ids)
  const rows = (leads ?? []) as { id: string; name: string | null; contact_id: string | null; owner_id: string | null; stage_id: string }[]
  const owners = [...new Set(rows.map((l) => l.owner_id).filter((x): x is string => !!x))]
  const stages = [...new Set(rows.map((l) => l.stage_id))]
  const [{ data: people }, { data: st }] = await Promise.all([
    owners.length ? db.from('profiles').select('user_id, full_name').in('user_id', owners) : Promise.resolve({ data: [] }),
    stages.length ? db.from('lead_stages').select('id, name').in('id', stages) : Promise.resolve({ data: [] }),
  ])
  const ownerName = new Map((people ?? []).map((p) => [p.user_id as string, (p.full_name as string | null) ?? null]))
  const stageName = new Map((st ?? []).map((s) => [s.id as string, s.name as string]))
  for (const l of rows) out.set(l.id, { id: l.id, name: l.name, contact_id: l.contact_id, owner_id: l.owner_id, owner_name: l.owner_id ? ownerName.get(l.owner_id) ?? null : null, stage: stageName.get(l.stage_id) ?? null })
  return out
}

export async function loadAppUserList(db: SupabaseClient, accountId: string, q: ListQuery) {
  const now = Date.now()
  let query = db.from('app_users').select(USER_COLUMNS, { count: 'exact' }).eq('account_id', accountId)
  // Any field: name, email, phone, id, profile properties, event names and event properties (migration 109).
  if (q.q) query = query.ilike('search_text', `%${q.q.toLowerCase()}%`)
  if (q.source) query = query.eq('source', q.source)
  if (q.linked === 'yes') query = query.not('lead_id', 'is', null)
  if (q.linked === 'no') query = query.is('lead_id', null)
  if (q.signed) query = query.gte('signed_up_at', new Date(now - q.signed * 86_400_000).toISOString())
  if (q.active) query = query.gte('last_seen_at', new Date(now - q.active * 86_400_000).toISOString())
  query =
    q.sort === 'name'
      ? query.order('name', { ascending: true, nullsFirst: false })
      : query.order(q.sort === 'last_seen' ? 'last_seen_at' : 'signed_up_at', { ascending: false, nullsFirst: false })
  const { data, count, error } = await query.order('id').range(q.page * PAGE, q.page * PAGE + PAGE - 1)
  if (error) throw error
  const users = (data ?? []) as AppUserRow[]
  const briefs = await leadBriefs(db, accountId, [...new Set(users.map((u) => u.lead_id).filter((x): x is string => !!x))])

  const since7 = new Date(now - 7 * 86_400_000).toISOString()
  const [total, new7, linked, sources] = await Promise.all([
    db.from('app_users').select('id', { count: 'exact', head: true }).eq('account_id', accountId),
    db.from('app_users').select('id', { count: 'exact', head: true }).eq('account_id', accountId).gte('signed_up_at', since7),
    db.from('app_users').select('id', { count: 'exact', head: true }).eq('account_id', accountId).not('lead_id', 'is', null),
    db.from('data_sources').select('kind, enabled, app_config, app_state').eq('account_id', accountId).in('kind', ['mixpanel', 'database']),
  ])
  return {
    users: users.map((u) => ({ ...u, lead: u.lead_id ? briefs.get(u.lead_id) ?? null : null })),
    total: count ?? 0,
    page: q.page,
    pageSize: PAGE,
    stats: { all: total.count ?? 0, new7: new7.count ?? 0, linked: linked.count ?? 0 },
    sources: (sources.data ?? [])
      .filter((s) => s.kind === 'database' || (s.app_config as { enabled?: boolean })?.enabled)
      .map((s) => ({ kind: s.kind as string, enabled: s.enabled as boolean, last: ((s.app_state as { last?: unknown })?.last ?? null) as { at: string; users: number; events: number; error?: string | null } | null })),
  }
}

export async function loadAppUser(db: SupabaseClient, accountId: string, id: string, before: string | null) {
  const { data: user } = await db.from('app_users').select(`${USER_COLUMNS}, properties`).eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!user) return null
  let ev = db.from('app_user_events').select('id, name, occurred_at, duration_seconds, recording_url, transcript, properties').eq('app_user_id', id)
  if (before) ev = ev.lt('occurred_at', before)
  const { data: events } = await ev.order('occurred_at', { ascending: false }).limit(51)
  const list = events ?? []
  const lead = user.lead_id ? (await leadBriefs(db, accountId, [user.lead_id as string])).get(user.lead_id as string) ?? null : null
  // Totals per event name (for the summary at the top of the panel).
  const { data: all } = await db.from('app_user_events').select('name, duration_seconds').eq('app_user_id', id).limit(20_000)
  const summary = new Map<string, { name: string; count: number; seconds: number }>()
  for (const e of (all ?? []) as { name: string; duration_seconds: number | string | null }[]) {
    const s = summary.get(e.name) ?? { name: e.name, count: 0, seconds: 0 }
    s.count += 1
    s.seconds += e.duration_seconds === null ? 0 : Number(e.duration_seconds)
    summary.set(e.name, s)
  }
  return {
    user: { ...user, lead },
    events: list.slice(0, 50),
    more: list.length > 50,
    summary: [...summary.values()].sort((a, b) => b.count - a.count).slice(0, 12),
  }
}
