import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { addDays, isValidTimeZone, localDate, zonedToUtc } from '@/lib/calendar/tz'
import { TASK_COLUMNS, TASK_VIEWS, cleanTaskInput, sortTasks, type Task, type TaskView } from '@/lib/tasks/core'
import { leadLabel } from '@/lib/leads/core'
import { assignsTasks, createTask, seesTeamTasks } from '@/lib/tasks/server'
import { taskErrorResponse } from './_shared'

const UUID = /^[0-9a-f-]{36}$/i
const LIMIT = 300

/**
 * Tasks: ?view=today|overdue|upcoming|nodate|done &who=me|team|<user id> &lead_id= &contact_id= &tz=
 * Without tasks.view_team you see only tasks for you or made by you.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const p = new URL(request.url).searchParams
    const db = supabaseAdmin()
    const tzIn = p.get('tz') ?? 'UTC'
    const tz = isValidTimeZone(tzIn) ? tzIn : 'UTC'
    const view = (TASK_VIEWS.includes(p.get('view') as TaskView) ? p.get('view') : null) as TaskView | null
    const team = seesTeamTasks(ctx)
    let q = db.from('tasks').select(TASK_COLUMNS).eq('account_id', ctx.accountId)

    const who = p.get('who') ?? 'me'
    if (!team) q = q.or(`assignee_id.eq.${ctx.userId},created_by.eq.${ctx.userId}`)
    if (who === 'me') q = q.eq('assignee_id', ctx.userId)
    else if (team && who === 'none') q = q.is('assignee_id', null)
    else if (team && UUID.test(who)) q = q.eq('assignee_id', who)

    const lead = p.get('lead_id')
    const contact = p.get('contact_id')
    if (lead && UUID.test(lead)) q = q.eq('lead_id', lead)
    if (contact && UUID.test(contact)) q = q.eq('contact_id', contact)

    const now = new Date()
    const endOfToday = new Date(zonedToUtc(addDays(localDate(now.getTime(), tz), 1), '00:00', tz)).toISOString()
    if (view === 'done') q = q.neq('status', 'open').order('done_at', { ascending: false })
    else if (view) {
      q = q.eq('status', 'open')
      if (view === 'overdue') q = q.lt('due_at', now.toISOString())
      else if (view === 'today') q = q.gte('due_at', now.toISOString()).lt('due_at', endOfToday)
      else if (view === 'upcoming') q = q.gte('due_at', endOfToday)
      else q = q.is('due_at', null)
    } else if (!lead && !contact) q = q.eq('status', 'open')

    const { data, error } = await q.limit(LIMIT)
    if (error) throw error
    const tasks = sortTasks((data ?? []) as Task[])
    // Names for the lead / contact each task is about.
    const leadIds = [...new Set(tasks.map((t) => t.lead_id).filter(Boolean))] as string[]
    const contactIds = [...new Set(tasks.filter((t) => !t.lead_id && t.contact_id).map((t) => t.contact_id))] as string[]
    const [leads, contacts] = await Promise.all([
      leadIds.length ? db.from('leads').select('id, name, phone, email, company').in('id', leadIds) : Promise.resolve({ data: [] }),
      contactIds.length ? db.from('contacts').select('id, name, phone').in('id', contactIds) : Promise.resolve({ data: [] }),
    ])
    const labels: Record<string, string> = {}
    for (const l of (leads.data ?? []) as { id: string; name: string | null; phone: string | null; email: string | null; company: string | null }[]) labels[l.id] = leadLabel(l)
    for (const c of (contacts.data ?? []) as { id: string; name: string | null; phone: string | null }[]) labels[c.id] = c.name || c.phone || ''
    return NextResponse.json({
      tasks: tasks.map((t) => ({ ...t, about: (t.lead_id && labels[t.lead_id]) || (t.contact_id && labels[t.contact_id]) || null })),
      team,
      canAssign: assignsTasks(ctx),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getPermissionContext()
    if (ctx.role === 'viewer') return NextResponse.json({ error: 'Viewers cannot add tasks.' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanTaskInput(body)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const task = await createTask(supabaseAdmin(), ctx, { ...clean.task, assignee_id: body && 'assignee_id' in body ? clean.task.assignee_id : undefined })
    return NextResponse.json({ task }, { status: 201 })
  } catch (err) {
    return taskErrorResponse(err) ?? toErrorResponse(err)
  }
}
