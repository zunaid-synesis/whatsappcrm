/** CC11 "My day" on the server: one agent's leads, tasks and meetings for today. */

import type { SupabaseClient } from '@supabase/supabase-js'
import { dayBounds, loadDayMeetings, todayIn } from '@/lib/calendar/digest'
import { loadStages } from '@/lib/leads/server'
import { loadTypes } from '@/lib/tasks/server'
import { appActivityText } from '@/lib/customer/core'
import { rankCallFirst, type DayFacts, type Ranked, type RankLead } from './core'

const MAX_LEADS = 2000

export interface MyDay {
  day: string
  facts: DayFacts
  meetings: { id: string; starts_at: string; ends_at: string | null; title: string; contact_name: string | null; company: string | null }[]
  tasks: { id: string; description: string | null; type: string | null; color: string | null; due_at: string | null; overdue: boolean; priority: string; lead_id: string | null; lead_name: string | null }[]
  new_leads: { id: string; name: string | null; phone: string | null; source: string }[]
  call_first: (Ranked & { contact_id: string | null; name: string | null; phone: string | null; company: string | null; stage: string | null; follow_up_at: string | null })[]
  pending_count: number
  open_leads: number
}

interface LeadRow {
  id: string
  contact_id: string | null
  name: string | null
  phone: string | null
  company: string | null
  source: string
  stage_id: string
  follow_up_at: string | null
  claimed_at: string | null
  created_at: string
  last_activity_at: string | null
  value: number | string | null
}

export async function loadMyDay(db: SupabaseClient, accountId: string, userId: string, agentName: string, tz: string, now = new Date()): Promise<MyDay> {
  const day = todayIn(tz, now.getTime())
  const { start, end } = dayBounds(day, tz)
  const nowMs = now.getTime()
  const stages = await loadStages(db, accountId)
  const openIds = stages.filter((s) => s.kind === 'open').map((s) => s.id)
  const stageName = new Map(stages.map((s) => [s.id, s.name]))

  const [meetingRows, taskRes, leadRes, types] = await Promise.all([
    loadDayMeetings(db, userId, day, tz).catch(() => []),
    db
      .from('tasks')
      .select('id, description, type_id, due_at, priority, lead_id')
      .eq('account_id', accountId)
      .eq('assignee_id', userId)
      .eq('status', 'open')
      .lt('due_at', new Date(end).toISOString())
      .order('due_at', { ascending: true })
      .limit(100),
    openIds.length
      ? db
          .from('leads')
          .select('id, contact_id, name, phone, company, source, stage_id, follow_up_at, claimed_at, created_at, last_activity_at, value')
          .eq('account_id', accountId)
          .eq('owner_id', userId)
          .in('stage_id', openIds)
          .order('created_at', { ascending: false })
          .limit(MAX_LEADS)
      : Promise.resolve({ data: [] as LeadRow[], error: null }),
    loadTypes(db, accountId).catch(() => []),
  ])
  if (taskRes.error) throw taskRes.error
  if (leadRes.error) throw leadRes.error
  const leads = (leadRes.data ?? []) as LeadRow[]
  const leadById = new Map(leads.map((l) => [l.id, l]))

  // Calls on my open leads: count, last call, did it connect.
  const calls = new Map<string, { n: number; last: string | null; connected: boolean | null }>()
  const ids = leads.map((l) => l.id)
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('calls').select('lead_id, started_at, connected').eq('account_id', accountId).in('lead_id', ids.slice(i, i + 200)).order('started_at', { ascending: true }).limit(10_000)
    for (const c of (data ?? []) as { lead_id: string; started_at: string; connected: boolean | null }[]) {
      const x = calls.get(c.lead_id) ?? { n: 0, last: null, connected: null }
      x.n += 1
      if (!x.last || c.started_at >= x.last) {
        x.last = c.started_at
        x.connected = c.connected
      }
      calls.set(c.lead_id, x)
    }
  }

  const rank: RankLead[] = leads.map((l) => {
    const c = calls.get(l.id)
    return { id: l.id, follow_up_at: l.follow_up_at, assigned_at: l.claimed_at ?? l.created_at, last_activity_at: l.last_activity_at, value: l.value === null ? null : Number(l.value), calls: c?.n ?? 0, last_call_at: c?.last ?? null, last_connected: c?.connected ?? null }
  })
  const ranked = rankCallFirst(rank, nowMs, start, end)

  // Task lead names (tasks may point at leads that are not open or not mine).
  const taskRows = (taskRes.data ?? []) as { id: string; description: string | null; type_id: string | null; due_at: string | null; priority: string; lead_id: string | null }[]
  const missing = [...new Set(taskRows.map((t) => t.lead_id).filter((id): id is string => !!id && !leadById.has(id)))]
  const otherNames = new Map<string, string | null>()
  if (missing.length) {
    const { data } = await db.from('leads').select('id, name, phone').eq('account_id', accountId).in('id', missing.slice(0, 200))
    for (const l of (data ?? []) as { id: string; name: string | null; phone: string | null }[]) otherNames.set(l.id, l.name ?? l.phone)
  }
  const typeOf = new Map(types.map((t) => [t.id, t]))
  const tasks = taskRows.map((t) => ({
    id: t.id,
    description: t.description,
    type: t.type_id ? typeOf.get(t.type_id)?.name ?? null : null,
    color: t.type_id ? typeOf.get(t.type_id)?.color ?? null : null,
    due_at: t.due_at,
    overdue: !!t.due_at && Date.parse(t.due_at) < nowMs,
    priority: t.priority,
    lead_id: t.lead_id,
    lead_name: t.lead_id ? (leadById.get(t.lead_id)?.name ?? leadById.get(t.lead_id)?.phone ?? otherNames.get(t.lead_id) ?? null) : null,
  }))

  const newLeads = leads.filter((l) => Date.parse(l.claimed_at ?? l.created_at) >= start).map((l) => ({ id: l.id, name: l.name, phone: l.phone, source: l.source }))
  const pending = leads.filter((l) => !calls.has(l.id)).length

  // App activity for the leads to call first (for the AI write-up).
  const app = new Map<string, string[]>()
  if (ranked.length) {
    const { data: fields } = await db.from('activity_fields').select('id, label, kind').eq('account_id', accountId).eq('enabled', true)
    if (fields?.length) {
      const { data: vals } = await db.from('lead_activity').select('lead_id, field_id, value_bool, value_num, value_time, value_text').eq('account_id', accountId).in('lead_id', ranked.map((r) => r.id))
      const f = new Map((fields as { id: string; label: string; kind: string }[]).map((x) => [x.id, x]))
      for (const v of (vals ?? []) as { lead_id: string; field_id: string; value_bool: boolean | null; value_num: number | string | null; value_time: string | null; value_text: string | null }[]) {
        const field = f.get(v.field_id)
        const text = field ? appActivityText(field.label, field.kind, { ...v, value_num: v.value_num === null ? null : Number(v.value_num) }) : null
        if (text) app.set(v.lead_id, [...(app.get(v.lead_id) ?? []), text])
      }
    }
  }

  const callFirst = ranked.map((r) => {
    const l = leadById.get(r.id) as LeadRow
    return { ...r, contact_id: l.contact_id, name: l.name, phone: l.phone, company: l.company, stage: stageName.get(l.stage_id) ?? null, follow_up_at: l.follow_up_at }
  })
  const meetings = meetingRows.map((m) => ({ id: m.id, starts_at: m.starts_at, ends_at: m.ends_at ?? null, title: m.title, contact_name: m.contact?.name ?? m.guest_name ?? null, company: m.contact?.company ?? null }))

  return {
    day,
    meetings,
    tasks,
    new_leads: newLeads,
    call_first: callFirst,
    pending_count: pending,
    open_leads: leads.length,
    facts: {
      day,
      agent_name: agentName,
      meetings: meetings.map((m) => ({ starts_at: m.starts_at, title: m.title, contact_name: m.contact_name, company: m.company })),
      tasks: tasks.map((t) => ({ description: t.description, type: t.type, due_at: t.due_at, overdue: t.overdue, lead_name: t.lead_name, priority: t.priority })),
      new_leads: newLeads.map((l) => ({ name: l.name, source: l.source })),
      pending_count: pending,
      open_leads: leads.length,
      call_first: callFirst.map((c) => ({ name: c.name, company: c.company, stage: c.stage, reasons: c.reasons, app: app.get(c.id) ?? [] })),
    },
  }
}
