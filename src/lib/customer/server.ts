import { leadActivity } from '@/lib/data-sources/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { LEAD_COLUMNS, type Lead, type LeadStage } from '@/lib/leads/core'
import { loadStages } from '@/lib/leads/server'
import { leadForContact } from '@/lib/calls/server'
import { canSeeLead, scopeLeads, type CallScope, type LeadScope } from '@/lib/leads/visibility'

const ALL: LeadScope = { all: true, userId: '' }
import {
  NOTE_COLUMNS,
  messageGroups,
  preview,
  sortNotes,
  appActivityText,
  sortTimeline,
  type BriefingFacts,
  type CustomerNote,
  type MessageRow,
  type TimelineItem,
} from './core'

export async function contactInAccount(db: SupabaseClient, accountId: string, contactId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(contactId)) return null
  const { data } = await db.from('contacts').select('id, name, phone, email, company').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  return data as { id: string; name: string | null; phone: string | null; email: string | null; company: string | null } | null
}

export async function loadNotes(db: SupabaseClient, contactId: string): Promise<CustomerNote[]> {
  const { data } = await db.from('contact_notes').select(NOTE_COLUMNS).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(200)
  return sortNotes((data ?? []) as CustomerNote[])
}

/** The lead card: the contact's open lead (else newest), its stages and how many leads they have. */
export async function loadCustomerLead(db: SupabaseClient, accountId: string, contactId: string, defaultStageNames?: Record<string, string>, scope?: LeadScope) {
  const leadId = await leadForContact(db, accountId, contactId)
  const [stages, leadRes, countRes] = await Promise.all([
    loadStages(db, accountId, defaultStageNames),
    leadId ? db.from('leads').select(LEAD_COLUMNS).eq('id', leadId).maybeSingle() : Promise.resolve({ data: null }),
    scopeLeads(db.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('contact_id', contactId), scope ?? ALL),
  ])
  // CC2: a teammate's lead stays hidden on a shared contact.
  const found = (leadRes.data ?? null) as Lead | null
  return { lead: found && canSeeLead(scope ?? ALL, found) ? found : null, stages: stages as LeadStage[], leadCount: countRes.count ?? 0 }
}

/** Everything that happened with this customer, newest first. */
export async function loadTimeline(db: SupabaseClient, accountId: string, contactId: string, tz: string, scopes?: { leads: LeadScope; calls: CallScope }): Promise<TimelineItem[]> {
  const { data: convs } = await db.from('conversations').select('id, channel').eq('account_id', accountId).eq('contact_id', contactId)
  const convIds = (convs ?? []).map((c) => c.id as string)
  const channels = new Map((convs ?? []).map((c) => [c.id as string, (c.channel as string) ?? 'whatsapp']))
  const { data: allLeads } = await db.from('leads').select('id, name, source, source_detail, created_at, owner_id').eq('account_id', accountId).eq('contact_id', contactId)
  // CC2: only leads (and their history) this member may see.
  const leads = (allLeads ?? []).filter((l) => canSeeLead(scopes?.leads ?? ALL, { owner_id: (l.owner_id as string | null) ?? null }))
  const leadIds = leads.map((l) => l.id as string)

  const [msgs, calls, notes, events, meetings, deals, stages, emails] = await Promise.all([
    convIds.length
      ? db.from('messages').select('id, conversation_id, sender_type, content_type, content_text, created_at').in('conversation_id', convIds).order('created_at', { ascending: false }).limit(600)
      : Promise.resolve({ data: [] }),
    db.from('calls').select('id, user_id, outcome_label, connected, note, started_at, logged_at, lead_id').eq('account_id', accountId).eq('contact_id', contactId).order('started_at', { ascending: false }).limit(100),
    db.from('contact_notes').select(NOTE_COLUMNS).eq('contact_id', contactId).neq('source', 'call').order('created_at', { ascending: false }).limit(100),
    leadIds.length
      ? db.from('lead_events').select('id, lead_id, user_id, kind, from_value, to_value, body, reason, reason_note, created_at').in('lead_id', leadIds).in('kind', ['created', 'stage', 'converted', 'repeat']).order('created_at', { ascending: false }).limit(100)
      : Promise.resolve({ data: [] }),
    db.from('meetings').select('id, title, starts_at, status, host_user_id').eq('account_id', accountId).eq('contact_id', contactId).order('starts_at', { ascending: false }).limit(50),
    db.from('deals').select('id, title, value, currency, status, created_at, stage:pipeline_stages(name)').eq('contact_id', contactId).order('created_at', { ascending: false }).limit(30),
    db.from('lead_stages').select('id, name').eq('account_id', accountId),
    db.from('emails').select('id, direction, subject, body_text, status, user_id, automated, created_at').eq('account_id', accountId).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(100),
  ])
  const stageName = new Map(((stages.data ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]))

  const items: TimelineItem[] = messageGroups((msgs.data ?? []) as MessageRow[], channels, tz)
  const seeCall = (c: { user_id: string | null; lead_id: string | null }) =>
    !scopes || scopes.calls.all || c.user_id === scopes.calls.userId || (c.lead_id !== null && leadIds.includes(c.lead_id))
  for (const c of ((calls.data ?? []) as { id: string; user_id: string | null; outcome_label: string | null; connected: boolean | null; note: string | null; started_at: string; logged_at: string | null; lead_id: string | null }[]).filter(seeCall)) {
    items.push({ id: `c:${c.id}`, kind: 'call', at: c.started_at, title: c.outcome_label ?? '', body: c.note, user_id: c.user_id, link: c.lead_id ? { lead_id: c.lead_id } : null, meta: { logged: Boolean(c.logged_at), connected: c.connected } })
  }
  for (const n of (notes.data ?? []) as CustomerNote[]) {
    items.push({ id: `n:${n.id}`, kind: 'note', at: n.created_at, title: '', body: n.note_text, user_id: n.user_id, link: n.lead_id ? { lead_id: n.lead_id } : null, meta: { pinned: n.pinned } })
  }
  for (const e of (events.data ?? []) as { id: string; lead_id: string; user_id: string | null; kind: string; from_value: string | null; to_value: string | null; body: string | null; reason?: string | null; reason_note?: string | null; created_at: string }[]) {
    if (e.kind === 'stage') {
      items.push({ id: `e:${e.id}`, kind: 'stage', at: e.created_at, title: stageName.get(e.to_value ?? '') ?? '', body: [e.reason, e.reason_note].filter(Boolean).join(' — ') || null, user_id: e.user_id, link: { lead_id: e.lead_id }, meta: { from: stageName.get(e.from_value ?? '') ?? null, automation: e.body === 'automation' } })
    } else {
      items.push({ id: `e:${e.id}`, kind: 'lead', at: e.created_at, title: e.kind, body: e.body, user_id: e.user_id, link: { lead_id: e.lead_id }, meta: { source: e.to_value } })
    }
  }
  for (const m of (meetings.data ?? []) as { id: string; title: string; starts_at: string; status: string; host_user_id: string }[]) {
    items.push({ id: `mt:${m.id}`, kind: 'meeting', at: m.starts_at, title: m.title, body: null, user_id: m.host_user_id, link: { meeting_id: m.id }, meta: { status: m.status, upcoming: m.starts_at > new Date().toISOString() } })
  }
  for (const d of (deals.data ?? []) as unknown as { id: string; title: string; value: number; currency: string | null; status: string | null; created_at: string; stage: { name: string } | null }[]) {
    items.push({ id: `d:${d.id}`, kind: 'deal', at: d.created_at, title: d.title, body: null, user_id: null, link: null, meta: { value: d.value, currency: d.currency ?? '', status: d.status, stage: d.stage?.name ?? null } })
  }
  for (const e of (emails.data ?? []) as { id: string; direction: string; subject: string; body_text: string; status: string; user_id: string | null; automated: boolean; created_at: string }[]) {
    const body = (e.body_text ?? '').replace(/\s+/g, ' ').trim()
    items.push({
      id: `em:${e.id}`,
      kind: 'email',
      at: e.created_at,
      title: e.subject,
      body: body.length > 140 ? `${body.slice(0, 139)}…` : body || null,
      user_id: e.user_id,
      link: null,
      meta: { incoming: e.direction === 'in', failed: e.status === 'failed', automation: e.automated },
    })
  }
  return sortTimeline(items)
}

/** Facts for the AI briefing, from the same data. */
export async function loadBriefingFacts(db: SupabaseClient, accountId: string, contactId: string): Promise<BriefingFacts | null> {
  const contact = await contactInAccount(db, accountId, contactId)
  if (!contact) return null
  const { data: convs } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contactId)
  const convIds = (convs ?? []).map((c) => c.id as string)
  const [{ lead, stages }, notes, calls, meetings, deals, tags, msgs] = await Promise.all([
    loadCustomerLead(db, accountId, contactId),
    loadNotes(db, contactId),
    db.from('calls').select('outcome_label, note, started_at').eq('account_id', accountId).eq('contact_id', contactId).order('started_at', { ascending: false }).limit(10),
    db.from('meetings').select('title, starts_at, status').eq('account_id', accountId).eq('contact_id', contactId).order('starts_at', { ascending: false }).limit(8),
    db.from('deals').select('title, value, currency, status, stage:pipeline_stages(name)').eq('contact_id', contactId).limit(10),
    db.from('contact_tags').select('tags(name)').eq('contact_id', contactId),
    convIds.length
      ? db.from('messages').select('sender_type, content_type, content_text, created_at').in('conversation_id', convIds).order('created_at', { ascending: false }).limit(40)
      : Promise.resolve({ data: [] }),
  ])
  // CC10: app activity (Mixpanel / webhook) joins the overview.
  const app = lead ? (await leadActivity(db, accountId, lead.id).catch(() => ({ items: [] }))).items.map((i) => appActivityText(i.label, i.kind, i.value)).filter((s): s is string => !!s) : []
  let owner: string | null = null
  if (lead?.owner_id) {
    const { data: p } = await db.from('profiles').select('full_name').eq('user_id', lead.owner_id).maybeSingle()
    owner = (p?.full_name as string | null) ?? null
  }
  return {
    app,
    name: contact.name || contact.phone || contact.email || 'Unknown',
    company: contact.company,
    phone: contact.phone,
    email: contact.email,
    tags: ((tags.data ?? []) as unknown as { tags: { name: string } | null }[]).map((t) => t.tags?.name).filter((n): n is string => Boolean(n)),
    lead: lead
      ? {
          stage: stages.find((s) => s.id === lead.stage_id)?.name ?? '',
          source: lead.source,
          source_detail: lead.source_detail,
          owner,
          follow_up_at: lead.follow_up_at,
          value: lead.value != null ? `${lead.value} ${lead.currency ?? ''}`.trim() : null,
          answers: lead.answers ?? {},
          created_at: lead.created_at,
        }
      : null,
    notes: notes.filter((n) => n.source !== 'call').map((n) => ({ at: n.created_at, text: n.note_text, pinned: n.pinned })),
    calls: ((calls.data ?? []) as { outcome_label: string | null; note: string | null; started_at: string }[]).map((c) => ({ at: c.started_at, outcome: c.outcome_label, note: c.note })),
    meetings: ((meetings.data ?? []) as { title: string; starts_at: string; status: string }[]).map((m) => ({ at: m.starts_at, title: m.title, status: m.status })),
    deals: ((deals.data ?? []) as unknown as { title: string; value: number; currency: string | null; status: string | null; stage: { name: string } | null }[]).map((d) => ({ title: d.title, value: `${d.value} ${d.currency ?? ''}`.trim(), stage: d.stage?.name ?? null, status: d.status })),
    messages: ((msgs.data ?? []) as MessageRow[])
      .reverse()
      .map((m) => ({ at: m.created_at, from: m.sender_type === 'customer' ? ('customer' as const) : ('us' as const), text: preview(m) })),
  }
}
