import type { SupabaseClient } from '@supabase/supabase-js'
import { setLeadFollowUp } from '@/lib/tasks/server'
import { findOrCreateBookingContact } from '@/lib/calendar/server'
import { accountCountry } from '@/lib/phone/account-country'
import { emailKey, samePhone, storablePhone } from '@/lib/phone/normalize'
import { fireLeadTrigger } from './automations'
import {
  DEFAULT_STAGES,
  LEAD_COLUMNS,
  entryStage,
  fillBlanks,
  type Lead,
  type LeadInput,
  type LeadSource,
  type LeadStage,
} from './core'
import { checkRecord } from '@/lib/duplicates/server'

const STAGE_COLUMNS = 'id, name, color, position, kind'

/**
 * The workspace's lead stages, in order. A workspace without any gets
 * the default set (names in the app's language, passed by the caller).
 */
export async function loadStages(db: SupabaseClient, accountId: string, defaultNames?: Record<string, string>): Promise<LeadStage[]> {
  const { data, error } = await db.from('lead_stages').select(STAGE_COLUMNS).eq('account_id', accountId).order('position')
  if (error) throw error
  if (data?.length) return data as LeadStage[]
  const rows = DEFAULT_STAGES.map((s, i) => ({
    account_id: accountId,
    name: defaultNames?.[s.key] ?? s.key,
    color: s.color,
    kind: s.kind,
    position: i,
    seed_key: s.key,
  }))
  // Two requests may seed at the same moment: the (account, seed_key)
  // constraint makes the second one a no-op.
  const { error: seedError } = await db.from('lead_stages').upsert(rows, { onConflict: 'account_id,seed_key', ignoreDuplicates: true })
  if (seedError) throw seedError
  const { data: seeded, error: readError } = await db.from('lead_stages').select(STAGE_COLUMNS).eq('account_id', accountId).order('position')
  if (readError) throw readError
  return (seeded ?? []) as LeadStage[]
}

export async function logLeadEvent(
  db: SupabaseClient,
  e: {
    leadId: string
    accountId: string
    userId: string | null
    kind: string
    from?: string | null
    to?: string | null
    body?: string | null
    /** CC3: the reason picked for a stage move. */
    reason?: { reasonId: string | null; reason: string | null; note: string | null } | null
  },
): Promise<void> {
  const { error } = await db.from('lead_events').insert({
    lead_id: e.leadId,
    account_id: e.accountId,
    user_id: e.userId,
    kind: e.kind,
    from_value: e.from ?? null,
    to_value: e.to ?? null,
    body: e.body ? e.body.slice(0, 5000) : null,
    ...(e.reason ? { reason_id: e.reason.reasonId, reason: e.reason.reason, reason_note: e.reason.note } : {}),
  })
  if (error) console.warn('[leads] event insert failed:', error.message)
}

/** Find or create the contact for a lead (phone first, then email). */
export async function linkContact(db: SupabaseClient, accountId: string, userId: string, lead: LeadInput): Promise<string | null> {
  if (lead.phone) {
    return findOrCreateBookingContact(db, accountId, userId, {
      name: lead.name ?? lead.phone,
      phone: lead.phone,
      email: lead.email,
      company: lead.company,
    })
  }
  if (lead.email) {
    const { data } = await db.from('contacts').select('id').eq('account_id', accountId).ilike('email', lead.email).limit(1).maybeSingle()
    return (data?.id as string | undefined) ?? null
  }
  return null
}

/** An existing lead for the same person (by contact, then email). */
export async function findDuplicateLead(
  db: SupabaseClient,
  accountId: string,
  contactId: string | null,
  email: string | null,
): Promise<Lead | null> {
  if (contactId) {
    const { data } = await db
      .from('leads')
      .select(LEAD_COLUMNS)
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (data) return data as Lead
  }
  if (email) {
    const { data } = await db
      .from('leads')
      .select(LEAD_COLUMNS)
      .eq('account_id', accountId)
      .ilike('email', email)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (data) return data as Lead
  }
  return null
}

/**
 * The next person in the workspace's round-robin rotation, or null when
 * the rotation is off or has nobody in it. Never throws.
 */
export async function nextRoundRobinOwner(db: SupabaseClient, accountId: string): Promise<string | null> {
  try {
    const { data, error } = await db.rpc('next_lead_owner', { p_account_id: accountId })
    if (error) {
      console.warn('[leads] round-robin failed:', error.message)
      return null
    }
    return (data as string | null) ?? null
  } catch (err) {
    console.warn('[leads] round-robin failed:', (err as Error).message)
    return null
  }
}

export interface CreateLeadArgs {
  accountId: string
  /** Who added it (null for automatic sources). */
  userId: string | null
  /** Used as contacts.user_id when a contact has to be created. */
  actingUserId: string
  input: LeadInput
  source: LeadSource
  sourceDetail?: string | null
  sourceRef?: string | null
  stageId?: string | null
  ownerId?: string | null
  /** 'merge' = a repeat submission updates the existing lead; 'skip' = leave it; 'new' = always a new lead. */
  onDuplicate?: 'merge' | 'skip' | 'new'
  stages?: LeadStage[]
  /** The Facebook form / Google Sheet that brought it in. */
  sourceId?: string | null
  /** The contact it belongs to, when already known (skips the phone/email lookup). */
  contactId?: string | null
  /** false = never give it to the rotation, even when round-robin is on. */
  roundRobin?: boolean
}

export type CreateLeadResult =
  | { status: 'created'; lead: Lead }
  | { status: 'merged' | 'skipped'; lead: Lead }
  | { status: 'exists'; lead: null }

/**
 * Add a lead from any source: links (or creates) the contact, merges a
 * repeat submission into the person's existing lead, records history.
 */
export async function createLead(db: SupabaseClient, a: CreateLeadArgs): Promise<CreateLeadResult> {
  // The same external lead (Facebook lead id, sheet row) only once.
  if (a.sourceRef) {
    const { data: same } = await db
      .from('leads')
      .select('id')
      .eq('account_id', a.accountId)
      .eq('source', a.source)
      .eq('source_ref', a.sourceRef)
      .maybeSingle()
    if (same) return { status: 'exists', lead: null }
  }
  // One way to read numbers everywhere: "01712…" is saved as "+8801712…"
  // in a Bangladesh workspace; numbers that don't fit stay as typed.
  const country = await accountCountry(db, a.accountId)
  a = { ...a, input: { ...a.input, phone: storablePhone(a.input.phone, country), email: emailKey(a.input.email) } }
  const contactId = a.contactId ?? (await linkContact(db, a.accountId, a.actingUserId, a.input))

  const mode = a.onDuplicate ?? 'merge'
  if (mode !== 'new') {
    let dup = await findDuplicateLead(db, a.accountId, contactId, a.input.email)
    // Matched only by email while the phone numbers differ: not proof of
    // one person. Save a new lead; the duplicate check suggests the pair.
    if (dup && !(contactId && dup.contact_id === contactId) && dup.phone && a.input.phone && !samePhone(dup.phone, a.input.phone, country)) {
      dup = null
    }
    if (dup) {
      if (mode === 'skip') return { status: 'skipped', lead: dup }
      const patch: Record<string, unknown> = { ...fillBlanks(dup, a.input), last_activity_at: new Date().toISOString(), updated_at: new Date().toISOString() }
      if (!dup.contact_id && contactId) patch.contact_id = contactId
      const { data: updated } = await db.from('leads').update(patch).eq('id', dup.id).select(LEAD_COLUMNS).single()
      await logLeadEvent(db, {
        leadId: dup.id,
        accountId: a.accountId,
        userId: a.userId,
        kind: 'repeat',
        to: a.source,
        body: a.sourceDetail ?? null,
      })
      await checkRecord(db, a.accountId, 'lead', dup.id)
      return { status: 'merged', lead: (updated ?? dup) as Lead }
    }
  }

  const stages = a.stages ?? (await loadStages(db, a.accountId))
  const stage = (a.stageId && stages.find((s) => s.id === a.stageId)) || entryStage(stages)
  if (!stage) throw new Error('No lead stage to start in')
  const now = new Date().toISOString()
  // No owner given: the next person in the rotation, when it's on.
  let ownerId = a.ownerId ?? null
  let roundRobin = false
  if (!ownerId && a.roundRobin !== false) {
    ownerId = await nextRoundRobinOwner(db, a.accountId)
    roundRobin = !!ownerId
  }
  const { data, error } = await db
    .from('leads')
    .insert({
      account_id: a.accountId,
      contact_id: contactId,
      stage_id: stage.id,
      owner_id: ownerId,
      claimed_at: ownerId ? now : null,
      name: a.input.name,
      phone: a.input.phone,
      email: a.input.email,
      company: a.input.company,
      source: a.source,
      source_detail: a.sourceDetail ?? null,
      source_ref: a.sourceRef ?? null,
      source_id: a.sourceId ?? null,
      answers: a.input.answers,
      value: a.input.value,
      currency: a.input.currency,
      follow_up_at: a.input.follow_up_at,
      created_by: a.userId,
    })
    .select(LEAD_COLUMNS)
    .single()
  if (error) {
    // Two imports of the same external lead at once: the other one won.
    if ((error as { code?: string }).code === '23505' && a.sourceRef) return { status: 'exists', lead: null }
    throw error
  }
  await logLeadEvent(db, { leadId: data.id, accountId: a.accountId, userId: a.userId, kind: 'created', to: a.source, body: a.sourceDetail ?? null })
  // CC4: a follow-up time is a follow-up task.
  if (a.input.follow_up_at) await setLeadFollowUp(db, { accountId: a.accountId, leadId: data.id as string, followUpAt: a.input.follow_up_at, actorId: a.userId })
  if (roundRobin) await logLeadEvent(db, { leadId: data.id, accountId: a.accountId, userId: null, kind: 'owner', to: ownerId, body: 'round_robin' })
  await fireLeadTrigger(db, { accountId: a.accountId, trigger: 'lead_created', leadId: data.id as string, contactId: (data.contact_id as string | null) ?? null, stageId: data.stage_id as string })
  // Never throws: a failed duplicate check must not block saving a lead.
  await checkRecord(db, a.accountId, 'lead', data.id as string)
  return { status: 'created', lead: data as Lead }
}

/**
 * Turn a qualified lead into a deal in a pipeline. The lead keeps a link
 * to the deal and moves to the first "won" stage if it isn't in one.
 */
export async function convertLeadToDeal(
  db: SupabaseClient,
  args: { accountId: string; userId: string; lead: Lead; pipelineId: string; stageId: string; title: string; value: number | null; currency: string },
): Promise<{ dealId: string } | { error: string }> {
  const { lead } = args
  if (lead.deal_id) return { error: 'This lead already has a deal.' }
  let contactId = lead.contact_id
  if (!contactId && lead.phone) {
    contactId = await linkContact(db, args.accountId, args.userId, { ...lead, value: lead.value, currency: lead.currency, follow_up_at: null, answers: {} })
  }
  if (!contactId) return { error: 'Add a phone number to this lead before turning it into a deal.' }

  const { data: stage } = await db
    .from('pipeline_stages')
    .select('id, pipeline_id, pipelines!inner(account_id)')
    .eq('id', args.stageId)
    .eq('pipeline_id', args.pipelineId)
    .eq('pipelines.account_id', args.accountId)
    .maybeSingle()
  if (!stage) return { error: 'Pick a pipeline stage.' }

  let assignedTo: string | null = null
  if (lead.owner_id) {
    const { data: prof } = await db.from('profiles').select('id').eq('user_id', lead.owner_id).maybeSingle()
    assignedTo = (prof?.id as string | undefined) ?? null
  }
  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', args.accountId)
    .eq('contact_id', contactId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()

  const { data: deal, error } = await db
    .from('deals')
    .insert({
      account_id: args.accountId,
      user_id: args.userId,
      pipeline_id: args.pipelineId,
      stage_id: args.stageId,
      contact_id: contactId,
      conversation_id: (conv?.id as string | undefined) ?? null,
      title: args.title.slice(0, 200),
      value: args.value ?? 0,
      currency: args.currency,
      assigned_to: assignedTo,
      status: 'open',
    })
    .select('id')
    .single()
  if (error) throw error

  const stages = await loadStages(db, args.accountId)
  const current = stages.find((s) => s.id === lead.stage_id)
  const won = current?.kind === 'won' ? current : stages.find((s) => s.kind === 'won')
  const now = new Date().toISOString()
  await db
    .from('leads')
    .update({
      deal_id: deal.id,
      contact_id: contactId,
      ...(won && won.id !== lead.stage_id ? { stage_id: won.id, stage_changed_at: now } : {}),
      last_activity_at: now,
      updated_at: now,
    })
    .eq('id', lead.id)
  if (won && won.id !== lead.stage_id) {
    await logLeadEvent(db, { leadId: lead.id, accountId: args.accountId, userId: args.userId, kind: 'stage', from: lead.stage_id, to: won.id })
  }
  await logLeadEvent(db, { leadId: lead.id, accountId: args.accountId, userId: args.userId, kind: 'converted', to: deal.id as string })
  return { dealId: deal.id as string }
}
