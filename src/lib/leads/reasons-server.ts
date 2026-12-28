// CC3: reasons for stage changes — database side.
import type { SupabaseClient } from '@supabase/supabase-js'
import { REASON_COLUMNS, resolveReason, type ChosenReason, type StageReason } from './reasons'

export async function loadReasons(db: SupabaseClient, accountId: string): Promise<StageReason[]> {
  const { data, error } = await db.from('lead_stage_reasons').select(REASON_COLUMNS).eq('account_id', accountId).order('position').order('created_at')
  if (error) throw error
  return (data ?? []) as StageReason[]
}

export async function reasonRequired(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('accounts').select('stage_reason_required').eq('id', accountId).maybeSingle()
  return !!data?.stage_reason_required
}

/** Check the reason sent with a move into `stageId`. */
export async function chooseReason(
  db: SupabaseClient,
  accountId: string,
  stageId: string,
  input: { reason_id?: unknown; reason_note?: unknown } | null | undefined,
): Promise<ReturnType<typeof resolveReason>> {
  const [reasons, required] = await Promise.all([loadReasons(db, accountId), reasonRequired(db, accountId)])
  return resolveReason(reasons, stageId, input, required)
}

export type { ChosenReason }
