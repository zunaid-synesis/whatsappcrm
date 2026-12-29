import type { SupabaseClient } from '@supabase/supabase-js'
import { setLeadFollowUp } from '@/lib/tasks/server'
import { getTranslations } from 'next-intl/server'
import { fireLeadTrigger } from '@/lib/leads/automations'
import { logLeadEvent } from '@/lib/leads/server'
import { DEFAULT_OUTCOME_KEYS, callSummary, storedOutcomes, type CallOutcome } from './core'

export interface CallRow {
  id: string
  account_id: string
  user_id: string | null
  contact_id: string | null
  lead_id: string | null
  conversation_id: string | null
  method: 'softphone' | 'phone' | 'integration'
  number: string | null
  outcome: string | null
  outcome_label: string | null
  connected: boolean | null
  positive: boolean | null
  note: string | null
  follow_up_at: string | null
  started_at: string
  logged_at: string | null
}

export const CALL_COLUMNS =
  'id, account_id, user_id, contact_id, lead_id, conversation_id, method, number, outcome, outcome_label, connected, positive, note, follow_up_at, started_at, logged_at, direction, answered_at, ended_at, duration_seconds, recording_url, recording_path'

async function defaultOutcomeLabels(): Promise<Record<string, string>> {
  try {
    const t = await getTranslations('Calls.defaultOutcomes')
    return Object.fromEntries(DEFAULT_OUTCOME_KEYS.map((o) => [o.key, t(o.key)]))
  } catch {
    return { no_answer: 'No answer', busy: 'Busy', interested: 'Interested', call_back: 'Call back', not_interested: 'Not interested', wrong_number: 'Wrong number' }
  }
}

export async function loadOutcomes(db: SupabaseClient, accountId: string): Promise<CallOutcome[]> {
  const { data } = await db.from('account_calling').select('call_outcomes').eq('account_id', accountId).maybeSingle()
  return storedOutcomes(data?.call_outcomes ?? null, await defaultOutcomeLabels())
}

/** The lead a call to this contact belongs to: the newest open one. */
export async function leadForContact(db: SupabaseClient, accountId: string, contactId: string): Promise<string | null> {
  const { data } = await db
    .from('leads')
    .select('id, deal_id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false })
    .limit(5)
  const rows = (data ?? []) as { id: string; deal_id: string | null }[]
  return (rows.find((r) => !r.deal_id) ?? rows[0])?.id ?? null
}

export interface LogInput {
  outcome: CallOutcome | null
  note: string | null
  followUpAt: string | null | undefined
  stageId: string | null | undefined
  /** CC3: why the lead moved stage. */
  reason?: { reasonId: string | null; reason: string | null; note: string | null } | null
}

/**
 * Save the after-call card: the call's outcome, note and follow-up, and
 * on the lead its stage, follow-up and history; a note on the contact so
 * the chat shows it. `outcome: null` = logged without an outcome (skip).
 */
export async function logCall(db: SupabaseClient, call: CallRow, userId: string, input: LogInput): Promise<CallRow> {
  const now = new Date().toISOString()
  const { data: saved, error } = await db
    .from('calls')
    .update({
      outcome: input.outcome?.key ?? null,
      outcome_label: input.outcome?.label ?? null,
      connected: input.outcome ? input.outcome.connected : null,
      positive: input.outcome ? input.outcome.positive : null,
      note: input.note,
      follow_up_at: input.followUpAt ?? null,
      logged_at: now,
    })
    .eq('id', call.id)
    .select(CALL_COLUMNS)
    .single()
  if (error) throw error
  const summary = callSummary(input.outcome?.label ?? null, input.note)

  if (call.lead_id) {
    const { data: lead } = await db.from('leads').select('id, stage_id').eq('id', call.lead_id).eq('account_id', call.account_id).maybeSingle()
    if (lead) {
      const patch: Record<string, unknown> = { last_activity_at: now, updated_at: now }
      if (input.followUpAt !== undefined) {
        patch.follow_up_at = input.followUpAt
        patch.follow_up_notified_at = null
      }
      let movedFrom: string | null = null
      if (input.stageId && input.stageId !== lead.stage_id) {
        const { data: st } = await db.from('lead_stages').select('id').eq('id', input.stageId).eq('account_id', call.account_id).maybeSingle()
        if (st) {
          patch.stage_id = input.stageId
          patch.stage_changed_at = now
          movedFrom = lead.stage_id as string
        }
      }
      await db.from('leads').update(patch).eq('id', lead.id)
      // CC4: the follow-up is a task; this moves it (or makes one, or cancels it).
      if (input.followUpAt !== undefined) await setLeadFollowUp(db, { accountId: call.account_id, leadId: lead.id as string, followUpAt: input.followUpAt, actorId: userId })
      await logLeadEvent(db, { leadId: lead.id as string, accountId: call.account_id, userId, kind: 'call', to: input.outcome?.key ?? null, body: summary })
      if (movedFrom) await logLeadEvent(db, { leadId: lead.id as string, accountId: call.account_id, userId, kind: 'stage', from: movedFrom, to: input.stageId as string, reason: input.reason ?? null })
      if (input.outcome) await fireLeadTrigger(db, { accountId: call.account_id, trigger: 'call_outcome', leadId: lead.id as string, contactId: call.contact_id, stageId: (patch.stage_id as string | undefined) ?? (lead.stage_id as string), outcome: input.outcome.key })
      if (movedFrom) await fireLeadTrigger(db, { accountId: call.account_id, trigger: 'lead_stage_changed', leadId: lead.id as string, contactId: call.contact_id, stageId: input.stageId as string })
    }
  }

  if (call.contact_id) {
    const { data: settings } = await db.from('account_calling').select('log_calls').eq('account_id', call.account_id).maybeSingle()
    if (settings?.log_calls !== false) {
      await db.from('contact_notes').insert({ contact_id: call.contact_id, account_id: call.account_id, user_id: userId, note_text: summary.slice(0, 5000), source: 'call', lead_id: call.lead_id })
    }
  }
  return saved as CallRow
}
