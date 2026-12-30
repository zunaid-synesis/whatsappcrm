import type { SupabaseClient } from '@supabase/supabase-js'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import { resultFromBody } from '@/lib/filters/request'
import { MAX_RECIPIENTS, type PlannedRecipient } from './core'
import { cleanAppUserFilter, loadAppUserAudience } from '@/lib/app-users/audience'
import { isUuid } from '@/lib/filters/core'
import { planFromAppUsers, planFromLeads } from './server'

/** Recipients for a bulk email from a filter result or picked leads. */
export async function plannedFromBody(db: SupabaseClient, ctx: PermissionContext, body: Record<string, unknown> | null): Promise<{ planned: PlannedRecipient[] } | { error: string }> {
  if (body?.audience === 'app_users') return plannedAppUsers(db, ctx.accountId, body)
  if (!body?.definition && !Array.isArray(body?.ids)) return { error: 'Choose who to email first.' }
  const out = await resultFromBody(db, ctx, body)
  if ('error' in out) return out
  if (out.result.rows.length > MAX_RECIPIENTS) return { error: `At most ${MAX_RECIPIENTS} people at a time. Narrow the list.` }
  return { planned: await planFromLeads(db, ctx.accountId, out.result.rows) }
}

export async function sendingRoom(db: SupabaseClient, accountId: string): Promise<{ limit: number; sent24h: number }> {
  const [{ data }, { count }] = await Promise.all([
    db.from('email_config').select('daily_limit').eq('account_id', accountId).maybeSingle(),
    db.from('email_campaign_recipients').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'sent').gte('sent_at', new Date(Date.now() - 86_400_000).toISOString()),
  ])
  return { limit: Number(data?.daily_limit ?? 300), sent24h: count ?? 0 }
}

/** Recipients among app users: picked ids, or a filter (Accounts created, App users, automations). */
export async function plannedAppUsers(db: SupabaseClient, accountId: string, body: Record<string, unknown>, skipEmails?: Set<string>): Promise<{ planned: PlannedRecipient[] } | { error: string }> {
  const ids = Array.isArray(body.app_ids) ? [...new Set(body.app_ids.filter(isUuid))].slice(0, MAX_RECIPIENTS + 1) : undefined
  if (ids && !ids.length) return { error: 'Pick at least one person.' }
  if (!ids && (!body.app_filter || typeof body.app_filter !== 'object')) return { error: 'Choose who to email first.' }
  const tz = typeof body.tz === 'string' ? body.tz : 'UTC'
  const { users, total } = await loadAppUserAudience(db, accountId, { ids, filter: ids ? undefined : cleanAppUserFilter(body.app_filter), tz, cap: MAX_RECIPIENTS + 1 })
  const left = skipEmails ? users.filter((u) => !skipEmails.has((u.email ?? '').trim().toLowerCase())) : users
  if (total > MAX_RECIPIENTS && !skipEmails) return { error: `At most ${MAX_RECIPIENTS} people at a time. Narrow the list.` }
  return { planned: await planFromAppUsers(db, accountId, left.slice(0, MAX_RECIPIENTS)) }
}
