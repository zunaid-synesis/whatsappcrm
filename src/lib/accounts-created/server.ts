/** Accounts created list. Server-only. */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AppUserRow } from '@/lib/app-users/list'
import { hasCallableNumber } from '@/lib/calling/calling'
import { addDays, countByDay, midnightUtc, type SignupQuery } from './core'

export const SIGNUP_PAGE = 50
const COLS = 'id, source, external_id, name, email, phone, signed_up_at, last_seen_at, lead_id, link_method, created_at'

export async function loadSignups(db: SupabaseClient, accountId: string, q: SignupQuery) {
  const start = midnightUtc(q.from, q.tz)
  const end = midnightUtc(addDays(q.to, 1), q.tz)
  // Same filters for the page of rows and for the per-day counts.
  type Filterable = ReturnType<ReturnType<SupabaseClient['from']>['select']>
  const scoped = (x: Filterable): Filterable => {
    let y = x.eq('account_id', accountId).gte('signed_up_at', start).lt('signed_up_at', end)
    if (q.source) y = y.eq('source', q.source)
    if (q.q) y = y.ilike('search_text', `%${q.q.toLowerCase()}%`)
    return y
  }

  const { data, count, error } = await scoped(db.from('app_users').select(COLS, { count: 'exact' }))
    .order('signed_up_at', { ascending: false })
    .order('id')
    .range(q.page * SIGNUP_PAGE, q.page * SIGNUP_PAGE + SIGNUP_PAGE - 1)
  if (error) throw error

  // Every sign-up time in the range, for the per-day chart (up to 50,000).
  const times: string[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data: page, error: e } = await scoped(db.from('app_users').select('signed_up_at')).order('signed_up_at').order('id').range(from, from + 999)
    if (e) throw e
    times.push(...((page ?? []) as { signed_up_at: string }[]).map((r) => r.signed_up_at))
    if (!page || page.length < 1000) break
  }

  const rows = (data ?? []) as AppUserRow[]
  const leadIds = [...new Set(rows.map((r) => r.lead_id).filter((x): x is string => !!x))]
  const { data: leads } = leadIds.length
    ? await db.from('leads').select('id, name').eq('account_id', accountId).in('id', leadIds)
    : { data: [] as { id: string; name: string | null }[] }
  const leadName = new Map((leads ?? []).map((l) => [l.id as string, (l.name as string | null) ?? null]))

  const [{ count: undated }, { data: sources }] = await Promise.all([
    db.from('app_users').select('id', { count: 'exact', head: true }).eq('account_id', accountId).is('signed_up_at', null),
    db.from('data_sources').select('kind, enabled').eq('account_id', accountId).in('kind', ['mixpanel', 'database']),
  ])

  return {
    from: q.from,
    to: q.to,
    tz: q.tz,
    total: count ?? 0,
    page: q.page,
    pageSize: SIGNUP_PAGE,
    days: countByDay(times, q),
    undated: undated ?? 0,
    sources: (sources ?? []).filter((s) => s.enabled).map((s) => s.kind as string),
    users: rows.map((r) => ({ ...r, lead_name: r.lead_id ? leadName.get(r.lead_id) ?? null : null })),
  }
}

export const CALL_LIST_MAX = 1000

export interface CallListItem {
  id: string
  name: string | null
  email: string | null
  phone: string
  lead_id: string | null
  signed_up_at: string | null
}

/**
 * Everyone in the same view who has a phone number, newest sign-up
 * first, for "Call everyone here" (up to 1,000 people).
 */
export async function loadCallList(db: SupabaseClient, accountId: string, q: SignupQuery) {
  const start = midnightUtc(q.from, q.tz)
  const end = midnightUtc(addDays(q.to, 1), q.tz)
  const items: CallListItem[] = []
  for (let from = 0; from < CALL_LIST_MAX; from += 500) {
    let query = db
      .from('app_users')
      .select('id, name, email, phone, lead_id, signed_up_at')
      .eq('account_id', accountId)
      .gte('signed_up_at', start)
      .lt('signed_up_at', end)
      .not('phone', 'is', null)
      .neq('phone', '')
    if (q.source) query = query.eq('source', q.source)
    if (q.q) query = query.ilike('search_text', `%${q.q.toLowerCase()}%`)
    const { data, error } = await query.order('signed_up_at', { ascending: false }).order('id').range(from, from + 499)
    if (error) throw error
    const rows = (data ?? []) as CallListItem[]
    items.push(...rows.filter((r) => hasCallableNumber(r.phone)))
    if (rows.length < 500) break
  }
  return { items: items.slice(0, CALL_LIST_MAX), capped: items.length >= CALL_LIST_MAX }
}
