import { checkRecord } from '@/lib/duplicates/server'
import { accountCountry } from '@/lib/phone/account-country'
import { storablePhone } from '@/lib/phone/normalize'
import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { LEAD_COLUMNS, cleanAnswers, cleanEmail, cleanPhone, type Lead } from '@/lib/leads/core'
import { linkContact, loadStages, logLeadEvent } from '@/lib/leads/server'
import { canEditLead, canSetOwner, isMember } from '@/lib/leads/access'
import { withPermissions, can, getPermissionContext } from '@/lib/auth/permissions-server'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'
import { fireLeadTrigger } from '@/lib/leads/automations'
import { chooseReason, type ChosenReason } from '@/lib/leads/reasons-server'
import { setLeadFollowUp } from '@/lib/tasks/server'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

async function loadLead(accountId: string, id: string): Promise<Lead | null> {
  if (!UUID.test(id)) return null
  const { data } = await supabaseAdmin().from('leads').select(LEAD_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as Lead | null) ?? null
}

// One lead with its history, contact and deal.
export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await getPermissionContext()
    const { accountId } = ctx
    const { id } = await params
    const lead = await loadLead(accountId, id)
    if (!lead || !canSeeLead(leadScopeOf(ctx), lead)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const [{ data: events }, { data: contact }, { data: deal }, { data: conversations }] = await Promise.all([
      db.from('lead_events').select('id, user_id, kind, from_value, to_value, body, reason, reason_note, created_at').eq('lead_id', id).order('created_at', { ascending: false }).limit(200),
      lead.contact_id ? db.from('contacts').select('id, name, phone, email, company').eq('id', lead.contact_id).maybeSingle() : Promise.resolve({ data: null }),
      lead.deal_id ? db.from('deals').select('id, title, value, currency, status, pipeline_id, stage:pipeline_stages(name)').eq('id', lead.deal_id).maybeSingle() : Promise.resolve({ data: null }),
      lead.contact_id
        ? db.from('conversations').select('id, channel, last_message_at').eq('account_id', accountId).eq('contact_id', lead.contact_id).order('last_message_at', { ascending: false, nullsFirst: false }).limit(5)
        : Promise.resolve({ data: [] }),
    ])
    return NextResponse.json({ lead, events: events ?? [], contact, deal, conversations: conversations ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Change stage, owner, follow-up, value or contact details.
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { accountId, userId, role } = ctx
    const canAssign = can(ctx, 'leads.assign')
    const { id } = await params
    const lead = await loadLead(accountId, id)
    if (!lead || !canSeeLead(leadScopeOf(ctx), lead)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const db = supabaseAdmin()
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = {}
    const events: { kind: string; from?: string | null; to?: string | null; reason?: ChosenReason | null }[] = []

    if ('owner_id' in body) {
      const ownerId = body.owner_id === null ? null : typeof body.owner_id === 'string' && UUID.test(body.owner_id) ? body.owner_id : undefined
      if (ownerId === undefined) return NextResponse.json({ error: 'Invalid owner' }, { status: 400 })
      if (ownerId !== lead.owner_id) {
        if (!canSetOwner(role, userId, lead.owner_id, ownerId, canAssign)) return NextResponse.json({ error: 'Only admins and team leads can reassign leads.' }, { status: 403 })
        if (ownerId && !(await isMember(db, accountId, ownerId))) return NextResponse.json({ error: 'Unknown team member.' }, { status: 400 })
        patch.owner_id = ownerId
        patch.claimed_at = ownerId ? now : null
        events.push({ kind: 'owner', from: lead.owner_id, to: ownerId })
      }
    }
    const editingOther = Object.keys(body).some((k) => k !== 'owner_id' && k !== 'reason_id' && k !== 'reason_note')
    if (editingOther && !canEditLead(role, userId, lead.owner_id, canAssign)) {
      return NextResponse.json({ error: 'This lead belongs to someone else.' }, { status: 403 })
    }
    if (typeof body.stage_id === 'string' && body.stage_id !== lead.stage_id) {
      const stages = await loadStages(db, accountId)
      if (!stages.some((s) => s.id === body.stage_id)) return NextResponse.json({ error: 'Unknown stage' }, { status: 400 })
      // CC3: the reason for the move (required when the workspace says so).
      const chosen = await chooseReason(db, accountId, body.stage_id, body)
      if ('error' in chosen) return NextResponse.json({ error: chosen.error, code: chosen.code }, { status: 400 })
      patch.stage_id = body.stage_id
      patch.stage_changed_at = now
      events.push({ kind: 'stage', from: lead.stage_id, to: body.stage_id, reason: chosen })
    }
    if ('follow_up_at' in body) {
      if (body.follow_up_at === null || body.follow_up_at === '') patch.follow_up_at = null
      else if (typeof body.follow_up_at === 'string' && Number.isFinite(Date.parse(body.follow_up_at))) patch.follow_up_at = new Date(body.follow_up_at).toISOString()
      else return NextResponse.json({ error: 'Invalid follow-up date' }, { status: 400 })
      // A new follow-up time gets its own reminder.
      patch.follow_up_notified_at = null
    }
    if ('value' in body) {
      const n = body.value === null || body.value === '' ? null : Number(body.value)
      if (n !== null && (!Number.isFinite(n) || n < 0 || n >= 1e10)) return NextResponse.json({ error: 'Invalid value' }, { status: 400 })
      patch.value = n === null ? null : Math.round(n * 100) / 100
    }
    if (typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency)) patch.currency = body.currency
    if ('secondary_phone' in body) {
      const v = typeof body.secondary_phone === 'string' ? body.secondary_phone.trim() : ''
      if (v.length > 40) return NextResponse.json({ error: 'The second phone is too long.' }, { status: 400 })
      patch.secondary_phone = v || null
    }
    if ('app_user_id' in body) {
      const v = typeof body.app_user_id === 'string' ? body.app_user_id.trim() : ''
      if (v.length > 200) return NextResponse.json({ error: 'The app user id is too long.' }, { status: 400 })
      patch.app_user_id = v || null
    }
    const details: Record<string, unknown> = {}
    for (const k of ['name', 'company'] as const) {
      if (k in body) details[k] = typeof body[k] === 'string' && (body[k] as string).trim() ? (body[k] as string).trim().slice(0, 200) : null
    }
    if ('phone' in body) {
      const ph = body.phone === '' || body.phone === null ? null : storablePhone(cleanPhone(body.phone), await accountCountry(db, accountId))
      if (body.phone && !ph) return NextResponse.json({ error: 'That phone number looks wrong.' }, { status: 400 })
      details.phone = ph
    }
    if ('email' in body) {
      const em = body.email === '' || body.email === null ? null : cleanEmail(body.email)
      if (body.email && !em) return NextResponse.json({ error: 'That email looks wrong.' }, { status: 400 })
      details.email = em
    }
    if ('answers' in body) details.answers = cleanAnswers(body.answers)
    if (Object.keys(details).length) {
      const next = { ...lead, ...details } as Lead
      if (!next.phone && !next.email) return NextResponse.json({ error: 'A lead needs a phone number or an email.' }, { status: 400 })
      Object.assign(patch, details)
      if (!lead.contact_id && (details.phone || details.email)) {
        const contactId = await linkContact(db, accountId, userId, { ...next, follow_up_at: null, answers: {} })
        if (contactId) patch.contact_id = contactId
      }
      events.push({ kind: 'edited' })
    }
    if (!Object.keys(patch).length) return NextResponse.json({ lead })
    patch.updated_at = now
    patch.last_activity_at = now
    const { data, error } = await db.from('leads').update(patch).eq('id', id).eq('account_id', accountId).select(LEAD_COLUMNS).single()
    if (error) throw error
    for (const e of events) await logLeadEvent(db, { leadId: id, accountId, userId, ...e })
    // CC4: the follow-up is a task; keep it in step.
    if ('follow_up_at' in patch) await setLeadFollowUp(db, { accountId, leadId: id, followUpAt: (patch.follow_up_at as string | null) ?? null, actorId: userId })
    if (patch.stage_id) {
      const saved = data as Lead
      after(() => fireLeadTrigger(db, { accountId, trigger: 'lead_stage_changed', leadId: id, contactId: saved.contact_id, stageId: saved.stage_id }))
    }
    // Phone or email changed: check for duplicates after answering.
    if ('phone' in details || 'email' in details) after(() => checkRecord(db, accountId, 'lead', id).then(() => undefined))
    return NextResponse.json({ lead: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('leads').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
