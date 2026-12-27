import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Lead triggers for automations (Sprint 13): a lead was created, moved
 * to another stage, or a call on it was logged with an outcome.
 *
 * Best-effort: a failing automation never breaks the lead change that
 * fired it. The engine is loaded lazily so this module (used by the lead
 * code) and the engine (which can move a lead's stage) don't import each
 * other at load time.
 */
export type LeadTrigger = 'lead_created' | 'lead_stage_changed' | 'call_outcome'

export async function fireLeadTrigger(
  db: SupabaseClient,
  t: { accountId: string; trigger: LeadTrigger; leadId: string; contactId: string | null; stageId?: string | null; outcome?: string | null },
): Promise<void> {
  try {
    // Skip the engine (and its checks) when nothing listens for this.
    const { count } = await db
      .from('automations')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', t.accountId)
      .eq('trigger_type', t.trigger)
      .eq('is_active', true)
    if (!count) return
    const { runAutomationsForTrigger } = await import('@/lib/automations/engine')
    await runAutomationsForTrigger({
      accountId: t.accountId,
      triggerType: t.trigger,
      contactId: t.contactId,
      context: { lead_id: t.leadId, stage_id: t.stageId ?? undefined, call_outcome: t.outcome ?? undefined },
    })
  } catch (err) {
    console.error('[leads] automation trigger failed:', t.trigger, (err as Error)?.message)
  }
}

/**
 * The move_lead_stage step: the lead from the trigger, else the contact's
 * open lead. Logs the change in the lead's history. Does not fire
 * lead_stage_changed again (no loops).
 */
export async function moveLeadStage(
  db: SupabaseClient,
  a: { accountId: string; leadId?: string | null; contactId?: string | null; stageId: string },
): Promise<string> {
  const { data: stage } = await db.from('lead_stages').select('id, name').eq('id', a.stageId).eq('account_id', a.accountId).maybeSingle()
  if (!stage) throw new Error('That lead stage no longer exists')
  let leadId = a.leadId ?? null
  if (!leadId && a.contactId) {
    const { leadForContact } = await import('@/lib/calls/server')
    leadId = await leadForContact(db, a.accountId, a.contactId)
  }
  if (!leadId) return 'no lead for this contact'
  const { data: lead } = await db.from('leads').select('id, stage_id').eq('id', leadId).eq('account_id', a.accountId).maybeSingle()
  if (!lead) return 'no lead for this contact'
  if (lead.stage_id === a.stageId) return `lead already in "${stage.name}"`
  const now = new Date().toISOString()
  const { error } = await db.from('leads').update({ stage_id: a.stageId, stage_changed_at: now, last_activity_at: now, updated_at: now }).eq('id', lead.id)
  if (error) throw error
  const { logLeadEvent } = await import('@/lib/leads/server')
  await logLeadEvent(db, { leadId: lead.id as string, accountId: a.accountId, userId: null, kind: 'stage', from: lead.stage_id as string, to: a.stageId, body: 'automation' })
  return `lead moved to "${stage.name}"`
}
