/** CC9 lead distribution on the server: who can receive leads, their stats, the batch, applying. */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import { leadScopeOf, scopeLeads } from '@/lib/leads/visibility'
import { loadStages, logLeadEvent } from '@/lib/leads/server'
import { notifyUserPush } from '@/lib/push/send'
import { MAX_BATCH, type AgentStats, type Assignment, type BatchLead } from './core'

/** Members who can own leads (not viewers), by id → name. */
export async function eligibleAgents(db: SupabaseClient, accountId: string): Promise<Map<string, string>> {
  const { data, error } = await db.from('profiles').select('user_id, full_name, account_role').eq('account_id', accountId).neq('account_role', 'viewer')
  if (error) throw error
  return new Map((data ?? []).map((p: { user_id: string; full_name: string | null }) => [p.user_id, p.full_name?.trim() || 'Teammate']))
}

async function all<T>(run: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>, max = 20_000): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await run(from, from + 999)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function agentStats(db: SupabaseClient, accountId: string, agents: Map<string, string>, ids: string[]): Promise<AgentStats[]> {
  const stages = await loadStages(db, accountId)
  const kind = new Map(stages.map((s) => [s.id, s.kind]))
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString()
  const now = new Date().toISOString()
  const [leads, tasks] = await Promise.all([
    all<{ owner_id: string; stage_id: string; source: string; stage_changed_at: string }>((f, t) =>
      db.from('leads').select('owner_id, stage_id, source, stage_changed_at').eq('account_id', accountId).in('owner_id', ids).range(f, t),
    ),
    all<{ assignee_id: string }>((f, t) => db.from('tasks').select('assignee_id').eq('account_id', accountId).eq('status', 'open').lte('due_at', now).in('assignee_id', ids).range(f, t)),
  ])
  const stats = new Map<string, AgentStats>(
    ids.map((id) => [id, { user_id: id, name: agents.get(id) ?? 'Teammate', open_leads: 0, follow_ups_due: 0, won_90d: 0, lost_90d: 0, won_by_source: {}, closed_by_source: {} }]),
  )
  for (const l of leads) {
    const s = stats.get(l.owner_id)
    if (!s) continue
    const k = kind.get(l.stage_id)
    if (k === 'open') s.open_leads += 1
    else if (l.stage_changed_at >= since && (k === 'won' || k === 'lost')) {
      if (k === 'won') {
        s.won_90d += 1
        s.won_by_source[l.source] = (s.won_by_source[l.source] ?? 0) + 1
      } else s.lost_90d += 1
      s.closed_by_source[l.source] = (s.closed_by_source[l.source] ?? 0) + 1
    }
  }
  for (const t of tasks) {
    const s = stats.get(t.assignee_id)
    if (s) s.follow_ups_due += 1
  }
  return [...stats.values()]
}

/** Pull back: the leads these agents own (open stages only, unless asked). */
export async function leadsOwnedBy(db: SupabaseClient, ctx: PermissionContext, owners: string[], openOnly: boolean): Promise<BatchLead[]> {
  const stages = await loadStages(db, ctx.accountId)
  const open = stages.filter((s) => s.kind === 'open').map((s) => s.id)
  const rows = await all<BatchLead>((f, t) => {
    let q = scopeLeads(db.from('leads').select('id, source, owner_id').eq('account_id', ctx.accountId).in('owner_id', owners), leadScopeOf(ctx))
    if (openOnly) q = q.in('stage_id', open)
    return q.order('created_at', { ascending: true }).range(f, t)
  }, MAX_BATCH + 1)
  return rows
}

const NOTE: Record<string, string> = { manual: 'shared_manual', even: 'shared_even', balance: 'shared_balance', ai: 'shared_ai', pull_back: 'pulled_back' }

/** Apply checked assignments: only leads in the account that the caller can see change. */
export async function applyAssignments(db: SupabaseClient, ctx: PermissionContext, list: Assignment[], mode: string): Promise<{ changed: number; perAgent: Record<string, number> }> {
  const ids = list.map((a) => a.lead_id)
  const current = new Map<string, { owner_id: string | null; name: string | null; phone: string | null; contact_id: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await scopeLeads(db.from('leads').select('id, owner_id, name, phone, contact_id').eq('account_id', ctx.accountId).in('id', ids.slice(i, i + 200)), leadScopeOf(ctx))
    if (error) throw error
    for (const l of data ?? []) current.set(l.id, l)
  }
  const moves = list.filter((a) => current.has(a.lead_id) && current.get(a.lead_id)?.owner_id !== a.owner_id)
  const byOwner = new Map<string | null, string[]>()
  for (const m of moves) byOwner.set(m.owner_id, [...(byOwner.get(m.owner_id) ?? []), m.lead_id])
  const now = new Date().toISOString()
  for (const [owner, leadIds] of byOwner) {
    for (let i = 0; i < leadIds.length; i += 200) {
      const part = leadIds.slice(i, i + 200)
      const { error } = await db.from('leads').update({ owner_id: owner, claimed_at: owner ? now : null, updated_at: now, last_activity_at: now }).eq('account_id', ctx.accountId).in('id', part)
      if (error) throw error
      await db.from('tasks').update({ assignee_id: owner, updated_at: now }).eq('account_id', ctx.accountId).eq('source', 'follow_up').eq('status', 'open').in('lead_id', part)
    }
  }
  const note = NOTE[mode] ?? null
  for (const m of moves) await logLeadEvent(db, { leadId: m.lead_id, accountId: ctx.accountId, userId: ctx.userId, kind: 'owner', from: current.get(m.lead_id)?.owner_id ?? null, to: m.owner_id, body: note })

  const perAgent: Record<string, number> = {}
  for (const [owner, leadIds] of byOwner) if (owner) perAgent[owner] = leadIds.length
  // One alert per agent who got leads (not for the person doing it).
  for (const [owner, leadIds] of byOwner) {
    if (!owner || owner === ctx.userId) continue
    const one = leadIds.length === 1 ? current.get(leadIds[0]) : null
    const title = one ? `Lead assigned to you: ${one.name ?? one.phone ?? ''}`.slice(0, 200) : `${leadIds.length} leads assigned to you`
    const url = one ? `/leads?lead=${leadIds[0]}` : '/leads?owner=me'
    await db.from('notifications').insert({ account_id: ctx.accountId, user_id: owner, type: 'lead_new', actor_user_id: ctx.userId, lead_id: one ? leadIds[0] : null, contact_id: one?.contact_id ?? null, title })
    await notifyUserPush({ db, userId: owner, kind: 'lead', payload: { title, body: '', url, tag: `assign-${ctx.userId}` } }).catch(() => undefined)
  }
  return { changed: moves.length, perAgent }
}
