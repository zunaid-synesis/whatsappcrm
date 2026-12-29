/**
 * CC8 Filters: the filter definition (groups of rules joined by AND / OR),
 * its validation, and matching one lead row. Pure: no database, no browser.
 */

import { localDate } from '@/lib/calendar/tz'

export type FieldType = 'text' | 'choice' | 'number' | 'date' | 'bool'
export type Op =
  | 'contains' | 'not_contains' | 'is' | 'is_not'
  | 'in' | 'not_in'
  | 'eq' | 'gt' | 'lt' | 'gte' | 'lte'
  | 'before' | 'after' | 'on' | 'last_days' | 'older_days' | 'next_days'
  | 'is_true' | 'is_false'
  | 'empty' | 'not_empty'

export const OPS: Record<FieldType, Op[]> = {
  text: ['contains', 'not_contains', 'is', 'is_not', 'empty', 'not_empty'],
  choice: ['in', 'not_in', 'empty', 'not_empty'],
  number: ['eq', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty'],
  date: ['last_days', 'older_days', 'next_days', 'on', 'before', 'after', 'empty', 'not_empty'],
  bool: ['is_true', 'is_false'],
}

/** Which related data a field needs loading. */
export type Source = 'lead' | 'calls' | 'tasks' | 'tags' | 'custom' | 'activity'

export const STATIC_FIELDS = {
  name: { type: 'text', source: 'lead' },
  phone: { type: 'text', source: 'lead' },
  email: { type: 'text', source: 'lead' },
  company: { type: 'text', source: 'lead' },
  source_detail: { type: 'text', source: 'lead' },
  app_user_id: { type: 'text', source: 'lead' },
  stage: { type: 'choice', source: 'lead' },
  stage_kind: { type: 'choice', source: 'lead' },
  source: { type: 'choice', source: 'lead' },
  owner: { type: 'choice', source: 'lead' },
  value: { type: 'number', source: 'lead' },
  created_at: { type: 'date', source: 'lead' },
  follow_up_at: { type: 'date', source: 'lead' },
  last_activity_at: { type: 'date', source: 'lead' },
  stage_changed_at: { type: 'date', source: 'lead' },
  calls_total: { type: 'number', source: 'calls' },
  calls_connected: { type: 'number', source: 'calls' },
  last_call_at: { type: 'date', source: 'calls' },
  last_outcome: { type: 'choice', source: 'calls' },
  tasks_open: { type: 'number', source: 'tasks' },
  tasks_overdue: { type: 'number', source: 'tasks' },
  tags: { type: 'choice', source: 'tags' },
} as const satisfies Record<string, { type: FieldType; source: Source }>

export type StaticField = keyof typeof STATIC_FIELDS
export const FIELD_GROUPS: { key: string; fields: StaticField[] }[] = [
  { key: 'lead', fields: ['name', 'phone', 'email', 'company', 'value', 'app_user_id'] },
  { key: 'pipeline', fields: ['stage', 'stage_kind', 'owner', 'source', 'source_detail'] },
  { key: 'dates', fields: ['created_at', 'follow_up_at', 'last_activity_at', 'stage_changed_at'] },
  { key: 'calls', fields: ['calls_total', 'calls_connected', 'last_call_at', 'last_outcome'] },
  { key: 'tasks', fields: ['tasks_open', 'tasks_overdue'] },
  { key: 'contact', fields: ['tags'] },
]

/** Activity field kinds (CC10) and the type each one filters as. */
export const ACTIVITY_TYPES: Record<string, FieldType> = {
  happened: 'bool',
  count: 'number',
  first_time: 'date',
  last_time: 'date',
  event_property: 'text',
  profile_property: 'text',
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DYNAMIC = /^(custom|activity):([0-9a-f-]{36})$/i

export type RuleValue = string | number | string[] | null

export interface Rule {
  field: string
  op: Op
  value?: RuleValue
}

export interface Group {
  op: 'and' | 'or'
  rules: Rule[]
}

export interface FilterDefinition {
  op: 'and' | 'or'
  groups: Group[]
}

export const MAX_GROUPS = 10
export const MAX_RULES = 20
export const MAX_CHOICES = 100

export const EMPTY_DEFINITION: FilterDefinition = { op: 'and', groups: [{ op: 'and', rules: [] }] }

/** A field's type. Activity fields need their kind; unknown ones are null. */
export function fieldType(field: string, activityKinds: Record<string, string> = {}): FieldType | null {
  if (field in STATIC_FIELDS) return STATIC_FIELDS[field as StaticField].type
  const m = DYNAMIC.exec(field)
  if (!m) return null
  if (m[1] === 'custom') return 'text'
  const kind = activityKinds[m[2].toLowerCase()]
  return kind ? ACTIVITY_TYPES[kind] ?? null : null
}

export function fieldSource(field: string): Source {
  if (field in STATIC_FIELDS) return STATIC_FIELDS[field as StaticField].source
  return field.startsWith('custom:') ? 'custom' : 'activity'
}

/** The related data a definition needs, so the server loads only that. */
export function sourcesOf(def: FilterDefinition): Set<Source> {
  const out = new Set<Source>(['lead'])
  for (const g of def.groups) for (const r of g.rules) out.add(fieldSource(r.field))
  return out
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

function cleanValue(type: FieldType, op: Op, value: unknown): { value: RuleValue } | { error: string } {
  if (op === 'empty' || op === 'not_empty' || op === 'is_true' || op === 'is_false') return { value: null }
  if (type === 'choice') {
    const list = Array.isArray(value) ? value : [value]
    const clean = [...new Set(list.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200))].slice(0, MAX_CHOICES)
    return clean.length ? { value: clean } : { error: 'Pick at least one value.' }
  }
  if (type === 'number' || op === 'last_days' || op === 'older_days' || op === 'next_days') {
    const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
    if (!Number.isFinite(n) || Math.abs(n) >= 1e12) return { error: 'Enter a number.' }
    if ((op === 'last_days' || op === 'older_days' || op === 'next_days') && (n < 0 || n > 3650 || !Number.isInteger(n))) return { error: 'Days must be a whole number from 0 to 3650.' }
    return { value: n }
  }
  if (type === 'date') {
    return typeof value === 'string' && DATE.test(value) && Number.isFinite(Date.parse(value)) ? { value } : { error: 'Pick a date.' }
  }
  const s = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
  if (!s) return { error: 'Enter a value.' }
  return { value: s.slice(0, 200) }
}

/** Validate a definition from the browser. Empty groups are dropped. */
export function cleanDefinition(raw: unknown, activityKinds: Record<string, string> = {}): { definition: FilterDefinition } | { error: string } {
  if (!raw || typeof raw !== 'object') return { error: 'Invalid filter.' }
  const r = raw as { op?: unknown; groups?: unknown }
  const groups = Array.isArray(r.groups) ? r.groups : []
  if (groups.length > MAX_GROUPS) return { error: `At most ${MAX_GROUPS} groups.` }
  const out: Group[] = []
  for (const g of groups) {
    if (!g || typeof g !== 'object') return { error: 'Invalid filter.' }
    const gr = g as { op?: unknown; rules?: unknown }
    const rules = Array.isArray(gr.rules) ? gr.rules : []
    if (rules.length > MAX_RULES) return { error: `At most ${MAX_RULES} conditions in a group.` }
    const clean: Rule[] = []
    for (const rule of rules) {
      const ru = (rule ?? {}) as { field?: unknown; op?: unknown; value?: unknown }
      const field = typeof ru.field === 'string' ? ru.field.toLowerCase() : ''
      const type = fieldType(field, activityKinds)
      if (!type) return { error: 'Unknown filter field.' }
      const op = ru.op as Op
      if (!OPS[type].includes(op)) return { error: 'That comparison does not fit the field.' }
      const v = cleanValue(type, op, ru.value)
      if ('error' in v) return v
      clean.push({ field, op, value: v.value })
    }
    if (clean.length) out.push({ op: gr.op === 'or' ? 'or' : 'and', rules: clean })
  }
  return { definition: { op: r.op === 'or' ? 'or' : 'and', groups: out } }
}

/** One lead with everything filters can look at. */
export interface FilterRow {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  source_detail: string | null
  app_user_id: string | null
  stage: string
  stage_kind: string | null
  source: string
  owner: string | null
  value: number | null
  created_at: string | null
  follow_up_at: string | null
  last_activity_at: string | null
  stage_changed_at: string | null
  calls_total: number
  calls_connected: number
  last_call_at: string | null
  last_outcome: string | null
  tasks_open: number
  tasks_overdue: number
  tags: string[]
  custom: Record<string, string | null>
  activity: Record<string, boolean | number | string | null>
}

export interface MatchContext {
  now: number
  tz: string
  userId: string
}

type Value = string | number | boolean | string[] | null | undefined

function valueOf(row: FilterRow, field: string): Value {
  if (field.startsWith('custom:')) return row.custom[field.slice(7)] ?? null
  if (field.startsWith('activity:')) return row.activity[field.slice(9)] ?? null
  return (row as unknown as Record<string, Value>)[field]
}

const DAY = 86_400_000
const isEmpty = (v: Value) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)

export function matchRule(rule: Rule, row: FilterRow, ctx: MatchContext): boolean {
  const v = valueOf(row, rule.field)
  if (rule.op === 'empty') return isEmpty(v)
  if (rule.op === 'not_empty') return !isEmpty(v)
  if (rule.op === 'is_true') return v === true
  if (rule.op === 'is_false') return v !== true

  if (rule.op === 'in' || rule.op === 'not_in') {
    const want = (Array.isArray(rule.value) ? rule.value : []).map((x) => (rule.field === 'owner' && x === 'me' ? ctx.userId : x))
    const noOwner = rule.field === 'owner' && want.includes('none')
    const have = Array.isArray(v) ? v : isEmpty(v) ? [] : [String(v)]
    const hit = have.some((h) => want.includes(h)) || (noOwner && have.length === 0)
    return rule.op === 'in' ? hit : !hit
  }

  if (rule.op === 'contains' || rule.op === 'not_contains' || rule.op === 'is' || rule.op === 'is_not') {
    const have = isEmpty(v) ? '' : String(v).toLowerCase()
    const want = String(rule.value ?? '').toLowerCase()
    if (rule.op === 'contains') return have.includes(want)
    if (rule.op === 'not_contains') return !have.includes(want)
    if (rule.op === 'is') return have === want
    return have !== want
  }

  if (isEmpty(v)) return false

  if (rule.op === 'eq' || rule.op === 'gt' || rule.op === 'gte' || rule.op === 'lt' || rule.op === 'lte') {
    const n = Number(v)
    const w = Number(rule.value)
    if (!Number.isFinite(n)) return false
    return rule.op === 'eq' ? n === w : rule.op === 'gt' ? n > w : rule.op === 'gte' ? n >= w : rule.op === 'lt' ? n < w : n <= w
  }

  const t = Date.parse(String(v))
  if (!Number.isFinite(t)) return false
  const days = Number(rule.value)
  if (rule.op === 'last_days') return t <= ctx.now && t >= ctx.now - days * DAY
  if (rule.op === 'older_days') return t < ctx.now - days * DAY
  if (rule.op === 'next_days') return t >= ctx.now && t <= ctx.now + days * DAY
  const day = localDate(t, ctx.tz)
  const want = String(rule.value)
  if (rule.op === 'on') return day === want
  if (rule.op === 'before') return day < want
  if (rule.op === 'after') return day > want
  return false
}

export function matches(def: FilterDefinition, row: FilterRow, ctx: MatchContext): boolean {
  const groups = def.groups.filter((g) => g.rules.length)
  if (!groups.length) return true
  const groupHit = (g: Group) => (g.op === 'or' ? g.rules.some((r) => matchRule(r, row, ctx)) : g.rules.every((r) => matchRule(r, row, ctx)))
  return def.op === 'or' ? groups.some(groupHit) : groups.every(groupHit)
}

export function ruleCount(def: FilterDefinition): number {
  return def.groups.reduce((a, g) => a + g.rules.length, 0)
}

export interface SavedFilter {
  id: string
  owner_id: string | null
  name: string
  definition: FilterDefinition
  shared: boolean
  created_at: string
  updated_at: string
}

export const SAVED_FILTER_COLUMNS = 'id, owner_id, name, definition, shared, created_at, updated_at'
export const MAX_SAVED_PER_USER = 100

export function cleanSavedInput(body: Record<string, unknown> | null, activityKinds: Record<string, string>, partial = false): { input: Partial<Pick<SavedFilter, 'name' | 'definition' | 'shared'>> } | { error: string } {
  if (!body) return { error: 'Invalid request.' }
  const input: Partial<Pick<SavedFilter, 'name' | 'definition' | 'shared'>> = {}
  if (!partial || 'name' in body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 80) return { error: 'Give the filter a name (up to 80 characters).' }
    input.name = name
  }
  if (!partial || 'definition' in body) {
    const d = cleanDefinition(body.definition, activityKinds)
    if ('error' in d) return d
    if (!ruleCount(d.definition)) return { error: 'Add at least one condition.' }
    input.definition = d.definition
  }
  if ('shared' in body) input.shared = body.shared === true
  return { input }
}

/** CSV cell: quoted, and spreadsheet formulas made harmless. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s
}

export function isUuid(s: unknown): s is string {
  return typeof s === 'string' && UUID.test(s)
}
