/** Email automations on the server: find who to email, start a bulk send, record who got it. */

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { effectivePermissions } from '@/lib/auth/permissions'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import type { AccountRole } from '@/lib/auth/roles'
import { MAX_RECIPIENTS, type PlannedRecipient } from '@/lib/bulk-email/core'
import { plannedAppUsers } from '@/lib/bulk-email/request'
import { createCampaign, planFromLeads } from '@/lib/bulk-email/server'
import { loadEmailConfig } from '@/lib/email/server'
import { activityKinds, runFilter } from '@/lib/filters/server'
import { cleanDefinition } from '@/lib/filters/core'
import { nextRunAt, type Audience, type AutomationStatus, type Mode } from './core'

export interface AutomationRow {
  id: string
  account_id: string
  created_by: string | null
  name: string
  audience: Audience
  filter: Record<string, unknown>
  subject: string
  body: string
  body_html: string | null
  template_id: string | null
  mode: Mode
  send_at: string | null
  status: AutomationStatus
  tz: string
  last_run_at: string | null
  next_run_at: string | null
  runs: number
  emailed: number
  last_error: string | null
  created_at: string
}

export const AUTOMATION_COLUMNS =
  'id, account_id, created_by, name, audience, filter, subject, body, body_html, template_id, mode, send_at, status, tz, last_run_at, next_run_at, runs, emailed, last_error, created_at'

/** The creator's view of leads (an automation sees the leads its creator can see). */
async function creatorContext(db: SupabaseClient, accountId: string, userId: string | null): Promise<PermissionContext | null> {
  if (!userId) return null
  const { data: p } = await db.from('profiles').select('account_id, account_role, custom_role_id').eq('user_id', userId).maybeSingle()
  if (!p || p.account_id !== accountId || !p.account_role) return null
  let perms: string[] = []
  if (p.custom_role_id) {
    const { data: r } = await db.from('account_roles').select('permissions').eq('id', p.custom_role_id).eq('account_id', accountId).maybeSingle()
    perms = (r?.permissions as string[] | undefined) ?? []
  }
  const role = p.account_role as AccountRole
  return { accountId, userId, role, permissions: effectivePermissions(role, perms), roleId: (p.custom_role_id as string | null) ?? null, roleName: null } as unknown as PermissionContext
}

/** Emails this automation already sent to (nobody gets it twice). */
async function alreadySent(db: SupabaseClient, automationId: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('email_automation_sends').select('email').eq('automation_id', automationId).range(from, from + 999)
    for (const r of data ?? []) out.add(r.email as string)
    if (!data || data.length < 1000) break
  }
  return out
}

/** Who the automation would email right now (before skipping people it already emailed). */
export async function plannedForAutomation(db: SupabaseClient, a: Pick<AutomationRow, 'id' | 'account_id' | 'created_by' | 'audience' | 'filter' | 'tz'>, skip?: Set<string>): Promise<{ planned: PlannedRecipient[] } | { error: string }> {
  if (a.audience === 'app_users') return plannedAppUsers(db, a.account_id, { app_filter: a.filter, tz: a.tz }, skip ?? new Set())
  const ctx = await creatorContext(db, a.account_id, a.created_by)
  if (!ctx) return { error: 'The person who made this automation is no longer in the workspace.' }
  let definition: unknown = a.filter.definition
  if (typeof a.filter.saved_filter_id === 'string') {
    const { data } = await db.from('saved_filters').select('definition').eq('id', a.filter.saved_filter_id).eq('account_id', a.account_id).maybeSingle()
    if (!data) return { error: 'The saved filter it uses was deleted.' }
    definition = data.definition
  }
  const d = cleanDefinition(definition ?? { op: 'and', groups: [] }, await activityKinds(db, a.account_id))
  if ('error' in d) return d
  const result = await runFilter(db, ctx, d.definition, a.tz)
  const planned = await planFromLeads(db, a.account_id, result.rows)
  const left = skip ? planned.filter((p) => !skip.has(p.email)) : planned
  return { planned: left.slice(0, MAX_RECIPIENTS) }
}

/** Run one automation now: email everyone who matches and hasn't had it. Returns how many were queued. */
export async function runAutomation(db: SupabaseClient, a: AutomationRow, now = Date.now()): Promise<number> {
  const done = (patch: Record<string, unknown>) =>
    db.from('email_automations').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', a.id)
  if (!(await loadEmailConfig(db, a.account_id))) {
    await done({ status: 'paused', last_error: 'Email is not set up (Settings → Email).', next_run_at: null })
    return 0
  }
  const sent = await alreadySent(db, a.id)
  const out = await plannedForAutomation(db, a, sent)
  const lastRun = new Date(now).toISOString()
  if ('error' in out) {
    await done({ status: 'paused', last_error: out.error.slice(0, 500), next_run_at: null, last_run_at: lastRun })
    return 0
  }
  const queued = out.planned.filter((p) => p.status === 'queued')
  let campaignId: string | null = null
  if (queued.length) {
    campaignId = await createCampaign(db, {
      accountId: a.account_id,
      userId: a.created_by,
      subject: a.subject,
      body: a.body,
      html: a.body_html,
      templateId: a.template_id,
      planned: queued,
      audience: a.audience,
      automationId: a.id,
    })
    for (let i = 0; i < queued.length; i += 500) {
      await db.from('email_automation_sends').upsert(queued.slice(i, i + 500).map((p) => ({ automation_id: a.id, email: p.email, campaign_id: campaignId })), { onConflict: 'automation_id,email', ignoreDuplicates: true })
    }
  }
  const status: AutomationStatus = a.mode === 'once' ? 'done' : 'active'
  await done({
    status,
    last_run_at: lastRun,
    next_run_at: nextRunAt({ status, mode: a.mode, send_at: a.send_at, last_run_at: lastRun }, now),
    runs: a.runs + 1,
    emailed: a.emailed + queued.length,
    last_error: null,
  })
  return queued.length
}

/** Cron pass: run every automation that is due. Never throws. */
export async function runEmailAutomations(opts: { db?: SupabaseClient; budgetMs?: number } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const deadline = Date.now() + (opts.budgetMs ?? 15_000)
  let queued = 0
  try {
    const nowIso = new Date().toISOString()
    const { data } = await db.from('email_automations').select(AUTOMATION_COLUMNS).eq('status', 'active').lte('next_run_at', nowIso).order('next_run_at').limit(10)
    for (const a of (data ?? []) as AutomationRow[]) {
      if (Date.now() > deadline) break
      // Claim it so two cron runs don't both send.
      const { data: claimed } = await db.from('email_automations').update({ next_run_at: new Date(Date.now() + 10 * 60_000).toISOString() }).eq('id', a.id).eq('status', 'active').lte('next_run_at', nowIso).select('id')
      if (!claimed?.length) continue
      queued += await runAutomation(db, a).catch(async (err) => {
        await db.from('email_automations').update({ last_error: String((err as Error)?.message ?? err).slice(0, 500) }).eq('id', a.id)
        return 0
      })
    }
  } catch (err) {
    console.warn('[email automations] run failed:', (err as Error)?.message)
  }
  return queued
}
