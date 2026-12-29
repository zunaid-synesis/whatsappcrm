/**
 * CC8 Filters on the server: load the leads a member may see, with only
 * the related data the filter uses, and match them. Matching runs in the
 * app (see core.ts) so every condition works the same everywhere.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import { leadScopeOf, scopeLeads } from '@/lib/leads/visibility'
import { loadStages } from '@/lib/leads/server'
import { matches, sourcesOf, type FilterDefinition, type FilterRow, type MatchContext } from './core'

/** Leads looked at per run. Workspaces above this see `truncated`. */
export const MAX_LEADS = 10_000
const PAGE = 1000
const CHUNK = 200

export interface FilterLead extends FilterRow {
  contact_id: string | null
  currency: string | null
}

export interface FilterResult {
  rows: FilterLead[]
  scanned: number
  truncated: boolean
}

async function pages<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max: number): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < max; from += PAGE) {
    const { data, error } = await fetchPage(from, Math.min(from + PAGE, max) - 1)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < PAGE) break
  }
  return out
}

async function chunked<T>(ids: string[], run: (part: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await run(ids.slice(i, i + CHUNK))
    if (error) throw error
    out.push(...(data ?? []))
  }
  return out
}

interface LeadDbRow {
  id: string
  contact_id: string | null
  stage_id: string
  owner_id: string | null
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  app_user_id: string | null
  source: string
  source_detail: string | null
  value: number | string | null
  currency: string | null
  follow_up_at: string | null
  stage_changed_at: string | null
  last_activity_at: string | null
  created_at: string | null
}

const LEAD_FIELDS = 'id, contact_id, stage_id, owner_id, name, phone, email, company, app_user_id, source, source_detail, value, currency, follow_up_at, stage_changed_at, last_activity_at, created_at'

/** Every lead this member may see, with what the definition needs. */
export async function loadFilterRows(db: SupabaseClient, ctx: PermissionContext, def: FilterDefinition, onlyIds?: string[]): Promise<{ rows: FilterLead[]; truncated: boolean }> {
  const { accountId } = ctx
  const scope = leadScopeOf(ctx)
  const leads = await pages<LeadDbRow>((from, to) => {
    let q = scopeLeads(db.from('leads').select(LEAD_FIELDS).eq('account_id', accountId), scope)
    if (onlyIds) q = q.in('id', onlyIds)
    return q.order('created_at', { ascending: false }).order('id').range(from, to)
  }, MAX_LEADS + 1)
  const truncated = leads.length > MAX_LEADS
  if (truncated) leads.length = MAX_LEADS

  const stages = await loadStages(db, accountId)
  const kindOf = new Map(stages.map((s) => [s.id, s.kind]))
  const rows = new Map<string, FilterLead>()
  for (const l of leads) {
    rows.set(l.id, {
      id: l.id,
      contact_id: l.contact_id,
      name: l.name,
      phone: l.phone,
      email: l.email,
      company: l.company,
      source_detail: l.source_detail,
      app_user_id: l.app_user_id,
      stage: l.stage_id,
      stage_kind: kindOf.get(l.stage_id) ?? null,
      source: l.source,
      owner: l.owner_id,
      value: l.value === null ? null : Number(l.value),
      currency: l.currency,
      created_at: l.created_at,
      follow_up_at: l.follow_up_at,
      last_activity_at: l.last_activity_at,
      stage_changed_at: l.stage_changed_at,
      calls_total: 0,
      calls_connected: 0,
      last_call_at: null,
      last_outcome: null,
      tasks_open: 0,
      tasks_overdue: 0,
      tags: [],
      custom: {},
      activity: {},
    })
  }
  const ids = [...rows.keys()]
  if (!ids.length) return { rows: [], truncated }
  const need = sourcesOf(def)

  if (need.has('calls')) {
    const calls = await chunked<{ lead_id: string; outcome: string | null; connected: boolean | null; started_at: string }>(ids, (part) =>
      db.from('calls').select('lead_id, outcome, connected, started_at').eq('account_id', accountId).in('lead_id', part).order('started_at', { ascending: true }).limit(20_000),
    )
    for (const c of calls) {
      const r = rows.get(c.lead_id)
      if (!r) continue
      r.calls_total += 1
      if (c.connected) r.calls_connected += 1
      if (!r.last_call_at || c.started_at >= r.last_call_at) {
        r.last_call_at = c.started_at
        r.last_outcome = c.outcome
      }
    }
  }

  if (need.has('tasks')) {
    const now = new Date().toISOString()
    const tasks = await chunked<{ lead_id: string; due_at: string | null }>(ids, (part) =>
      db.from('tasks').select('lead_id, due_at').eq('account_id', accountId).eq('status', 'open').in('lead_id', part).limit(20_000),
    )
    for (const t of tasks) {
      const r = rows.get(t.lead_id)
      if (!r) continue
      r.tasks_open += 1
      if (t.due_at && t.due_at < now) r.tasks_overdue += 1
    }
  }

  const byContact = new Map<string, FilterLead[]>()
  for (const r of rows.values()) if (r.contact_id) byContact.set(r.contact_id, [...(byContact.get(r.contact_id) ?? []), r])
  const contactIds = [...byContact.keys()]

  if (need.has('tags') && contactIds.length) {
    const tags = await chunked<{ contact_id: string; tag_id: string }>(contactIds, (part) => db.from('contact_tags').select('contact_id, tag_id').in('contact_id', part).limit(50_000))
    for (const t of tags) for (const r of byContact.get(t.contact_id) ?? []) r.tags.push(t.tag_id)
  }

  if (need.has('custom') && contactIds.length) {
    const fieldIds = def.groups.flatMap((g) => g.rules.filter((r) => r.field.startsWith('custom:')).map((r) => r.field.slice(7)))
    const vals = await chunked<{ contact_id: string; custom_field_id: string; value: string | null }>(contactIds, (part) =>
      db.from('contact_custom_values').select('contact_id, custom_field_id, value').in('contact_id', part).in('custom_field_id', [...new Set(fieldIds)]).limit(50_000),
    )
    for (const v of vals) for (const r of byContact.get(v.contact_id) ?? []) r.custom[v.custom_field_id] = v.value
  }

  if (need.has('activity')) {
    const fieldIds = [...new Set(def.groups.flatMap((g) => g.rules.filter((r) => r.field.startsWith('activity:')).map((r) => r.field.slice(9))))]
    const vals = await chunked<{ lead_id: string; field_id: string; value_bool: boolean | null; value_num: number | string | null; value_time: string | null; value_text: string | null }>(ids, (part) =>
      db.from('lead_activity').select('lead_id, field_id, value_bool, value_num, value_time, value_text').eq('account_id', accountId).in('field_id', fieldIds).in('lead_id', part).limit(50_000),
    )
    for (const v of vals) {
      const r = rows.get(v.lead_id)
      if (!r) continue
      r.activity[v.field_id] = v.value_bool ?? (v.value_num !== null ? Number(v.value_num) : null) ?? v.value_time ?? v.value_text
    }
  }

  return { rows: [...rows.values()], truncated }
}

export async function runFilter(db: SupabaseClient, ctx: PermissionContext, def: FilterDefinition, tz: string, onlyIds?: string[]): Promise<FilterResult> {
  const { rows, truncated } = await loadFilterRows(db, ctx, def, onlyIds)
  const m: MatchContext = { now: Date.now(), tz, userId: ctx.userId }
  return { rows: rows.filter((r) => matches(def, r, m)), scanned: rows.length, truncated }
}

/** Activity field kinds by id, for validating activity conditions. */
export async function activityKinds(db: SupabaseClient, accountId: string): Promise<Record<string, string>> {
  const { data } = await db.from('activity_fields').select('id, kind').eq('account_id', accountId)
  return Object.fromEntries((data ?? []).map((f: { id: string; kind: string }) => [f.id.toLowerCase(), f.kind]))
}

export type SortKey = 'created' | 'activity' | 'follow_up' | 'name' | 'calls' | 'last_call'

export function sortRows(rows: FilterLead[], sort: SortKey): FilterLead[] {
  const by = (f: (r: FilterLead) => string | number | null, dir: 1 | -1) => (a: FilterLead, b: FilterLead) => {
    const x = f(a)
    const y = f(b)
    if (x === y) return 0
    if (x === null) return 1
    if (y === null) return -1
    return x < y ? -dir : dir
  }
  const cmp =
    sort === 'activity' ? by((r) => r.last_activity_at, -1)
    : sort === 'follow_up' ? by((r) => r.follow_up_at, 1)
    : sort === 'name' ? by((r) => (r.name ?? r.phone ?? '').toLowerCase(), 1)
    : sort === 'calls' ? by((r) => r.calls_total, -1)
    : sort === 'last_call' ? by((r) => r.last_call_at, -1)
    : by((r) => r.created_at, -1)
  return [...rows].sort(cmp)
}
