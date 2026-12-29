// CC4: tasks — pure helpers, no I/O.

import { addDays, localDate, zonedToUtc } from '@/lib/calendar/tz'

export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export type Priority = (typeof PRIORITIES)[number]
export type TaskStatus = 'open' | 'done' | 'cancelled'

export interface TaskType {
  id: string
  name: string
  color: string
  system_key: 'follow_up' | null
  enabled: boolean
  position: number
}

export interface Task {
  id: string
  type_id: string | null
  description: string | null
  due_at: string | null
  priority: Priority
  lead_id: string | null
  contact_id: string | null
  assignee_id: string | null
  created_by: string | null
  status: TaskStatus
  done_at: string | null
  done_by: string | null
  source: 'manual' | 'follow_up'
  created_at: string
  updated_at: string
}

export const TASK_COLUMNS =
  'id, type_id, description, due_at, priority, lead_id, contact_id, assignee_id, created_by, status, done_at, done_by, source, created_at, updated_at'
export const TYPE_COLUMNS = 'id, name, color, system_key, enabled, position'
export const MAX_TYPES = 30

export type TaskView = 'today' | 'overdue' | 'upcoming' | 'nodate' | 'done'
export const TASK_VIEWS: readonly TaskView[] = ['today', 'overdue', 'upcoming', 'nodate', 'done']

/** Where an open task sits: overdue, today (rest of today), upcoming, or no date. */
export function taskBucket(t: Pick<Task, 'status' | 'due_at'>, now: number, tz: string): TaskView {
  if (t.status !== 'open') return 'done'
  if (!t.due_at) return 'nodate'
  const due = Date.parse(t.due_at)
  if (due < now) return 'overdue'
  const endOfToday = zonedToUtc(addDays(localDate(now, tz), 1), '00:00', tz)
  return due < endOfToday ? 'today' : 'upcoming'
}

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

/** Soonest first, then most urgent; undated last; done newest first. */
export function sortTasks<T extends Pick<Task, 'status' | 'due_at' | 'priority' | 'done_at' | 'created_at'>>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    if (a.status !== 'open' || b.status !== 'open') return Date.parse(b.done_at ?? b.created_at) - Date.parse(a.done_at ?? a.created_at)
    const da = a.due_at ? Date.parse(a.due_at) : Infinity
    const db = b.due_at ? Date.parse(b.due_at) : Infinity
    return da - db || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
  })
}

export interface TaskInput {
  type_id: string | null
  description: string | null
  due_at: string | null
  priority: Priority
  lead_id: string | null
  contact_id: string | null
  assignee_id: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const optId = (v: unknown): string | null | 'bad' => (v === null || v === undefined || v === '' ? null : typeof v === 'string' && UUID.test(v) ? v : 'bad')

/** Validate a create (all fields) or an update (only the fields sent). */
export function cleanTaskInput(body: Record<string, unknown> | null, partial = false): { task: Partial<TaskInput> } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const out: Partial<TaskInput> = {}
  const has = (k: string) => !partial || k in body
  for (const k of ['type_id', 'lead_id', 'contact_id', 'assignee_id'] as const) {
    if (!has(k)) continue
    const v = optId(body[k])
    if (v === 'bad') return { error: `Invalid ${k.replace('_id', '')}.` }
    out[k] = v
  }
  if (has('description')) {
    const d = typeof body.description === 'string' ? body.description.trim() : ''
    if (d.length > 2000) return { error: 'Keep the description under 2,000 characters.' }
    out.description = d || null
  }
  if (has('due_at')) {
    const v = body.due_at
    if (v === null || v === undefined || v === '') out.due_at = null
    else if (typeof v === 'string' && Number.isFinite(Date.parse(v))) out.due_at = new Date(v).toISOString()
    else return { error: 'Invalid due time.' }
  }
  if (has('priority')) {
    const p = body.priority ?? 'normal'
    if (!PRIORITIES.includes(p as Priority)) return { error: 'Invalid priority.' }
    out.priority = p as Priority
  }
  if (!partial && !out.type_id && !out.description) return { error: 'Pick a type or write what the task is.' }
  return { task: out }
}

export function cleanTypeInput(body: Record<string, unknown> | null, partial = false): { type: Partial<Pick<TaskType, 'name' | 'color' | 'enabled' | 'position'>> } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const out: Partial<Pick<TaskType, 'name' | 'color' | 'enabled' | 'position'>> = {}
  if (!partial || 'name' in body) {
    const n = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : ''
    if (!n || n.length > 60) return { error: 'Name: 1–60 characters.' }
    out.name = n
  }
  if ('color' in body) {
    if (typeof body.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(body.color)) return { error: 'Invalid color.' }
    out.color = body.color
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return { error: 'enabled must be true or false.' }
    out.enabled = body.enabled
  }
  if ('position' in body) {
    const p = Number(body.position)
    if (!Number.isInteger(p) || p < 0 || p > 1000) return { error: 'Invalid position.' }
    out.position = p
  }
  return { type: out }
}

/** The lead's follow-up time: the earliest open follow-up task. */
export function leadFollowUp(tasks: Pick<Task, 'status' | 'source' | 'due_at'>[]): string | null {
  const due = tasks.filter((t) => t.status === 'open' && t.source === 'follow_up' && t.due_at).map((t) => t.due_at as string)
  if (!due.length) return null
  return due.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b))
}
