// CC4: tasks — database side.
import type { SupabaseClient } from '@supabase/supabase-js'
import { can, type PermissionContext } from '@/lib/auth/permissions-server'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'
import { leadLabel } from '@/lib/leads/core'
import { notifyUserPush } from '@/lib/push/send'
import { TASK_COLUMNS, TYPE_COLUMNS, leadFollowUp, type Task, type TaskInput, type TaskType } from './core'

export class TaskError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/** Sees (and edits) every task in the workspace. */
export const seesTeamTasks = (ctx: PermissionContext) => can(ctx, 'tasks.view_team')
/** May give a task to someone else. */
export const assignsTasks = (ctx: PermissionContext) => can(ctx, 'tasks.view_team') || can(ctx, 'leads.assign')

export function canSeeTask(ctx: PermissionContext, t: Pick<Task, 'assignee_id' | 'created_by'>): boolean {
  return seesTeamTasks(ctx) || t.assignee_id === ctx.userId || t.created_by === ctx.userId
}

export async function loadTypes(db: SupabaseClient, accountId: string): Promise<TaskType[]> {
  const { data, error } = await db.from('task_types').select(TYPE_COLUMNS).eq('account_id', accountId).order('position').order('created_at')
  if (error) throw error
  if (!data?.length) {
    // Workspaces made before the seed trigger existed.
    await db.rpc('seed_task_types', { p_account_id: accountId })
    const again = await db.from('task_types').select(TYPE_COLUMNS).eq('account_id', accountId).order('position')
    return (again.data ?? []) as TaskType[]
  }
  return data as TaskType[]
}

export async function followUpTypeId(db: SupabaseClient, accountId: string): Promise<string | null> {
  const types = await loadTypes(db, accountId)
  return types.find((t) => t.system_key === 'follow_up')?.id ?? null
}

export async function loadTask(db: SupabaseClient, accountId: string, id: string): Promise<Task | null> {
  const { data } = await db.from('tasks').select(TASK_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as Task | null) ?? null
}

/** Check the lead / contact / person / type a task points at, and fill the contact from the lead. */
async function checkLinks(db: SupabaseClient, ctx: PermissionContext, input: Partial<TaskInput>, current?: Task): Promise<Partial<TaskInput>> {
  const out = { ...input }
  if (out.lead_id) {
    const { data: lead } = await db.from('leads').select('id, owner_id, contact_id').eq('id', out.lead_id).eq('account_id', ctx.accountId).maybeSingle()
    if (!lead || !canSeeLead(leadScopeOf(ctx), { owner_id: (lead.owner_id as string | null) ?? null })) throw new TaskError('Unknown lead.', 400)
    if (out.contact_id === undefined || out.contact_id === null) out.contact_id = (lead.contact_id as string | null) ?? null
  }
  if (out.contact_id) {
    const { data } = await db.from('contacts').select('id').eq('id', out.contact_id).eq('account_id', ctx.accountId).maybeSingle()
    if (!data) throw new TaskError('Unknown contact.', 400)
  }
  if (out.assignee_id !== undefined && out.assignee_id !== (current?.assignee_id ?? undefined)) {
    if (out.assignee_id && out.assignee_id !== ctx.userId && !assignsTasks(ctx)) throw new TaskError('You can only make tasks for yourself.', 403)
    if (out.assignee_id) {
      const { data } = await db.from('profiles').select('user_id').eq('account_id', ctx.accountId).eq('user_id', out.assignee_id).maybeSingle()
      if (!data) throw new TaskError('Unknown team member.', 400)
    }
  }
  if (out.type_id) {
    const { data } = await db.from('task_types').select('id').eq('id', out.type_id).eq('account_id', ctx.accountId).maybeSingle()
    if (!data) throw new TaskError('Unknown task type.', 400)
  }
  return out
}

async function tellAssignee(db: SupabaseClient, accountId: string, task: Task, actorId: string): Promise<void> {
  if (!task.assignee_id || task.assignee_id === actorId) return
  const { data: type } = task.type_id ? await db.from('task_types').select('name').eq('id', task.type_id).maybeSingle() : { data: null }
  const title = `New task: ${(type?.name as string | undefined) ?? 'Task'}`.slice(0, 200)
  await db.from('notifications').insert({
    account_id: accountId,
    user_id: task.assignee_id,
    type: 'task_assigned',
    task_id: task.id,
    lead_id: task.lead_id,
    contact_id: task.contact_id,
    title,
    body: (task.description ?? '').slice(0, 300) || null,
  })
}

export async function createTask(db: SupabaseClient, ctx: PermissionContext, input: Partial<TaskInput>): Promise<Task> {
  const clean = await checkLinks(db, ctx, { ...input, assignee_id: input.assignee_id === undefined ? ctx.userId : input.assignee_id })
  const fuType = await followUpTypeId(db, ctx.accountId)
  const source = clean.lead_id && clean.type_id && clean.type_id === fuType ? 'follow_up' : 'manual'
  const { data, error } = await db
    .from('tasks')
    .insert({ account_id: ctx.accountId, ...clean, priority: clean.priority ?? 'normal', created_by: ctx.userId, source })
    .select(TASK_COLUMNS)
    .single()
  if (error) throw error
  const task = data as Task
  if (task.source === 'follow_up' && task.lead_id) await syncLeadFollowUp(db, task.lead_id)
  await tellAssignee(db, ctx.accountId, task, ctx.userId)
  return task
}

export async function updateTask(db: SupabaseClient, ctx: PermissionContext, task: Task, input: Partial<TaskInput> & { status?: 'open' | 'done' | 'cancelled' }): Promise<Task> {
  const clean = await checkLinks(db, ctx, input, task)
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { ...clean, updated_at: now }
  if (clean.due_at !== undefined && clean.due_at !== task.due_at) patch.notified_at = null
  if (input.status && input.status !== task.status) {
    patch.status = input.status
    patch.done_at = input.status === 'open' ? null : now
    patch.done_by = input.status === 'open' ? null : ctx.userId
  }
  if (clean.type_id !== undefined || clean.lead_id !== undefined) {
    const fuType = await followUpTypeId(db, ctx.accountId)
    const typeId = clean.type_id !== undefined ? clean.type_id : task.type_id
    const leadId = clean.lead_id !== undefined ? clean.lead_id : task.lead_id
    patch.source = leadId && typeId && typeId === fuType ? 'follow_up' : 'manual'
  }
  const { data, error } = await db.from('tasks').update(patch).eq('id', task.id).eq('account_id', ctx.accountId).select(TASK_COLUMNS).single()
  if (error) throw error
  const saved = data as Task
  for (const leadId of new Set([task.source === 'follow_up' ? task.lead_id : null, saved.source === 'follow_up' ? saved.lead_id : null])) {
    if (leadId) await syncLeadFollowUp(db, leadId)
  }
  if (saved.assignee_id !== task.assignee_id) await tellAssignee(db, ctx.accountId, saved, ctx.userId)
  return saved
}

export async function deleteTask(db: SupabaseClient, ctx: PermissionContext, task: Task): Promise<void> {
  const { error } = await db.from('tasks').delete().eq('id', task.id).eq('account_id', ctx.accountId)
  if (error) throw error
  if (task.source === 'follow_up' && task.lead_id) await syncLeadFollowUp(db, task.lead_id)
}

/** leads.follow_up_at mirrors the earliest open follow-up task (and its reminder state). */
export async function syncLeadFollowUp(db: SupabaseClient, leadId: string): Promise<void> {
  const { data } = await db.from('tasks').select('id, status, source, due_at, notified_at').eq('lead_id', leadId).eq('source', 'follow_up').eq('status', 'open')
  const rows = (data ?? []) as (Pick<Task, 'status' | 'source' | 'due_at'> & { notified_at: string | null })[]
  const due = leadFollowUp(rows)
  const first = rows.find((r) => r.due_at === due)
  await db.from('leads').update({ follow_up_at: due, follow_up_notified_at: first?.notified_at ?? null }).eq('id', leadId)
}

/**
 * The lead's follow-up time was set from the lead or the after-call card:
 * move its open follow-up task (or make one for the lead's owner), or
 * cancel it when the follow-up is cleared.
 */
export async function setLeadFollowUp(
  db: SupabaseClient,
  args: { accountId: string; leadId: string; followUpAt: string | null; actorId: string | null },
): Promise<void> {
  const { data: open } = await db
    .from('tasks')
    .select('id, due_at')
    .eq('lead_id', args.leadId)
    .eq('source', 'follow_up')
    .eq('status', 'open')
    .order('due_at', { ascending: true, nullsFirst: false })
  const now = new Date().toISOString()
  if (args.followUpAt === null) {
    if (open?.length) {
      await db.from('tasks').update({ status: 'cancelled', done_at: now, done_by: args.actorId, updated_at: now }).in('id', open.map((t) => t.id as string))
    }
  } else if (open?.length) {
    if (open[0].due_at !== args.followUpAt) await db.from('tasks').update({ due_at: args.followUpAt, notified_at: null, updated_at: now }).eq('id', open[0].id as string)
  } else {
    const [{ data: lead }, typeId] = await Promise.all([
      db.from('leads').select('owner_id, contact_id').eq('id', args.leadId).maybeSingle(),
      followUpTypeId(db, args.accountId),
    ])
    await db.from('tasks').insert({
      account_id: args.accountId,
      type_id: typeId,
      due_at: args.followUpAt,
      lead_id: args.leadId,
      contact_id: (lead?.contact_id as string | null) ?? null,
      assignee_id: (lead?.owner_id as string | null) ?? null,
      created_by: args.actorId,
      source: 'follow_up',
    })
  }
  await syncLeadFollowUp(db, args.leadId)
}

/** Tasks missed by more than this (cron down) get no late push. */
const LATE_LIMIT_MS = 6 * 3600_000

/** Cron pass: remind each task's person when it is due (in-app + push), once per due time. Never throws. */
export async function runTaskReminders(opts: { db: SupabaseClient; now?: Date }): Promise<number> {
  const { db } = opts
  const now = opts.now ?? new Date()
  let sent = 0
  try {
    const { data } = await db
      .from('tasks')
      .select('id, account_id, type_id, description, lead_id, contact_id, assignee_id, source')
      .eq('status', 'open')
      .not('assignee_id', 'is', null)
      .is('notified_at', null)
      .lte('due_at', now.toISOString())
      .gte('due_at', new Date(now.getTime() - LATE_LIMIT_MS).toISOString())
      .order('due_at', { ascending: true })
      .limit(100)
    for (const t of (data ?? []) as Pick<Task, 'id' | 'type_id' | 'description' | 'lead_id' | 'contact_id' | 'assignee_id' | 'source'>[] & { account_id: string }[]) {
      const task = t as typeof t & { account_id: string }
      // Claim it first so overlapping cron runs remind once.
      const { data: claimed } = await db.from('tasks').update({ notified_at: now.toISOString() }).eq('id', task.id).is('notified_at', null).select('id')
      if (!claimed?.length) continue
      const [{ data: type }, { data: lead }] = await Promise.all([
        task.type_id ? db.from('task_types').select('name').eq('id', task.type_id).maybeSingle() : Promise.resolve({ data: null }),
        task.lead_id ? db.from('leads').select('name, phone, email, company').eq('id', task.lead_id).maybeSingle() : Promise.resolve({ data: null }),
      ])
      const what = (type?.name as string | undefined) ?? 'Task'
      const who = lead ? leadLabel(lead as { name: string | null; phone: string | null; email: string | null }) : null
      const title = (who ? `${what}: ${who}` : what).slice(0, 200)
      const body = (task.description ?? '').slice(0, 300) || [lead?.company, lead?.phone].filter(Boolean).join(' · ') || 'Due now'
      await db.from('notifications').insert({
        account_id: task.account_id,
        user_id: task.assignee_id,
        type: 'task_due',
        task_id: task.id,
        lead_id: task.lead_id,
        contact_id: task.contact_id,
        title,
        body,
      })
      await notifyUserPush({
        db,
        userId: task.assignee_id as string,
        kind: 'followup',
        now,
        payload: { title, body, url: task.lead_id ? `/leads?lead=${task.lead_id}` : '/tasks', tag: `task-${task.id}`, renotify: true },
      })
      if (task.source === 'follow_up' && task.lead_id) await db.from('leads').update({ follow_up_notified_at: now.toISOString() }).eq('id', task.lead_id)
      sent++
    }
  } catch (err) {
    console.warn('[tasks] reminders failed:', (err as Error)?.message)
  }
  return sent
}
