import type { SupabaseClient } from '@supabase/supabase-js'
import type { PermissionContext } from '@/lib/auth/permissions-server'
import { resultFromBody } from '@/lib/filters/request'
import { MAX_RECIPIENTS, type PlannedRecipient } from './core'
import { planFromLeads } from './server'

/** Recipients for a bulk email from a filter result or picked leads. */
export async function plannedFromBody(db: SupabaseClient, ctx: PermissionContext, body: Record<string, unknown> | null): Promise<{ planned: PlannedRecipient[] } | { error: string }> {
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
