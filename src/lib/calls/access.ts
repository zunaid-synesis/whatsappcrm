// Who may open a call, play its recording or see its review.
import type { SupabaseClient } from '@supabase/supabase-js'
import { can, type PermissionContext } from '@/lib/auth/permissions-server'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'

export interface CallAccessRow {
  id: string
  user_id: string | null
  lead_id: string | null
  recording_url: string | null
  recording_path: string | null
}

/** Same rule as the calls table: my own, calls.view_all, or a lead I can see. */
export async function canSeeCall(db: SupabaseClient, ctx: PermissionContext, call: Pick<CallAccessRow, 'user_id' | 'lead_id'>): Promise<boolean> {
  if (call.user_id === ctx.userId || can(ctx, 'calls.view_all') || can(ctx, 'calls.qa')) return true
  if (!call.lead_id) return false
  const { data } = await db.from('leads').select('owner_id').eq('id', call.lead_id).eq('account_id', ctx.accountId).maybeSingle()
  return !!data && canSeeLead(leadScopeOf(ctx), { owner_id: (data.owner_id as string | null) ?? null })
}

/** Recordings: the agent who made the call, and people with calls.qa. */
export const hearsRecording = (ctx: PermissionContext, call: Pick<CallAccessRow, 'user_id'>) => call.user_id === ctx.userId || can(ctx, 'calls.qa')

export async function loadCall(db: SupabaseClient, accountId: string, id: string): Promise<CallAccessRow | null> {
  const { data } = await db.from('calls').select('id, user_id, lead_id, recording_url, recording_path').eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as CallAccessRow | null) ?? null
}
