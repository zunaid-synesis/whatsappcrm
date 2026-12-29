import { describe, expect, it } from 'vitest'
import { cleanDefinition, cleanSavedInput, csvCell, matches, sourcesOf, type FilterDefinition, type FilterRow } from './core'

const NOW = Date.parse('2026-12-29T12:00:00Z')
const ctx = { now: NOW, tz: 'UTC', userId: 'me-id' }
const ACT = '11111111-1111-4111-8111-111111111111'
const CF = '22222222-2222-4222-8222-222222222222'

const row = (o: Partial<FilterRow> = {}): FilterRow => ({
  id: 'l1', name: 'Ana Silva', phone: '+8801711000000', email: null, company: 'Acme', source_detail: 'Winter form', app_user_id: null,
  stage: 'st-new', stage_kind: 'open', source: 'facebook', owner: null, value: 500,
  created_at: '2026-12-20T09:00:00Z', follow_up_at: '2026-12-28T09:00:00Z', last_activity_at: '2026-12-28T09:00:00Z', stage_changed_at: null,
  calls_total: 3, calls_connected: 1, last_call_at: '2026-12-27T10:00:00Z', last_outcome: 'no_answer', tasks_open: 1, tasks_overdue: 1,
  tags: ['t-vip'], custom: { [CF]: 'Dhaka' }, activity: { [ACT]: true },
  ...o,
})
const def = (groups: FilterDefinition['groups'], op: 'and' | 'or' = 'and'): FilterDefinition => ({ op, groups })
const one = (rule: FilterDefinition['groups'][0]['rules'][0], r = row()) => matches(def([{ op: 'and', rules: [rule] }]), r, ctx)

describe('matching', () => {
  it('text, choice and number', () => {
    expect(one({ field: 'name', op: 'contains', value: 'silva' })).toBe(true)
    expect(one({ field: 'email', op: 'empty', value: null })).toBe(true)
    expect(one({ field: 'stage', op: 'in', value: ['st-new', 'st-x'] })).toBe(true)
    expect(one({ field: 'stage', op: 'not_in', value: ['st-new'] })).toBe(false)
    expect(one({ field: 'value', op: 'gte', value: 500 })).toBe(true)
    expect(one({ field: 'calls_connected', op: 'eq', value: 0 })).toBe(false)
  })
  it('owner: me and unassigned', () => {
    expect(one({ field: 'owner', op: 'in', value: ['none'] })).toBe(true)
    expect(one({ field: 'owner', op: 'in', value: ['me'] }, row({ owner: 'me-id' }))).toBe(true)
    expect(one({ field: 'owner', op: 'not_in', value: ['none'] }, row({ owner: 'x' }))).toBe(true)
  })
  it('dates: relative days and calendar days', () => {
    expect(one({ field: 'follow_up_at', op: 'last_days', value: 2 })).toBe(true)
    expect(one({ field: 'follow_up_at', op: 'next_days', value: 7 })).toBe(false)
    expect(one({ field: 'created_at', op: 'older_days', value: 7 })).toBe(true)
    expect(one({ field: 'created_at', op: 'on', value: '2026-12-20' })).toBe(true)
    expect(one({ field: 'created_at', op: 'before', value: '2026-12-20' })).toBe(false)
    expect(one({ field: 'stage_changed_at', op: 'after', value: '2020-01-01' })).toBe(false)
  })
  it('calendar days follow the time zone', () => {
    const late = row({ created_at: '2026-12-20T20:00:00Z' })
    expect(matches(def([{ op: 'and', rules: [{ field: 'created_at', op: 'on', value: '2026-12-21' }] }]), late, { ...ctx, tz: 'Asia/Dhaka' })).toBe(true)
  })
  it('tags, custom fields and app activity', () => {
    expect(one({ field: 'tags', op: 'in', value: ['t-vip'] })).toBe(true)
    expect(one({ field: 'tags', op: 'empty', value: null })).toBe(false)
    expect(one({ field: `custom:${CF}`, op: 'is', value: 'dhaka' })).toBe(true)
    expect(one({ field: `activity:${ACT}`, op: 'is_true', value: null })).toBe(true)
    expect(one({ field: `activity:${ACT}`, op: 'is_false', value: null }, row({ activity: {} }))).toBe(true)
  })
  it('AND / OR inside and between groups', () => {
    const facebook = { field: 'source', op: 'in' as const, value: ['facebook'] }
    const manual = { field: 'source', op: 'in' as const, value: ['manual'] }
    const vip = { field: 'tags', op: 'in' as const, value: ['t-vip'] }
    expect(matches(def([{ op: 'or', rules: [manual, facebook] }]), row(), ctx)).toBe(true)
    expect(matches(def([{ op: 'and', rules: [manual, facebook] }]), row(), ctx)).toBe(false)
    expect(matches(def([{ op: 'and', rules: [manual] }, { op: 'and', rules: [vip] }], 'or'), row(), ctx)).toBe(true)
    expect(matches(def([{ op: 'and', rules: [manual] }, { op: 'and', rules: [vip] }], 'and'), row(), ctx)).toBe(false)
    expect(matches(def([]), row(), ctx)).toBe(true)
  })
})

describe('cleanDefinition', () => {
  it('keeps good rules and drops empty groups', () => {
    const d = cleanDefinition({ op: 'or', groups: [{ op: 'and', rules: [{ field: 'Calls_Total', op: 'gt', value: '2' }] }, { rules: [] }] })
    expect(d).toEqual({ definition: { op: 'or', groups: [{ op: 'and', rules: [{ field: 'calls_total', op: 'gt', value: 2 }] }] } })
  })
  it('rejects unknown fields, wrong comparisons and bad values', () => {
    expect(cleanDefinition({ groups: [{ rules: [{ field: 'password', op: 'is', value: 'x' }] }] })).toHaveProperty('error')
    expect(cleanDefinition({ groups: [{ rules: [{ field: 'stage', op: 'gt', value: 1 }] }] })).toHaveProperty('error')
    expect(cleanDefinition({ groups: [{ rules: [{ field: 'stage', op: 'in', value: [] }] }] })).toHaveProperty('error')
    expect(cleanDefinition({ groups: [{ rules: [{ field: 'created_at', op: 'on', value: '29/12/2026' }] }] })).toHaveProperty('error')
    expect(cleanDefinition({ groups: [{ rules: [{ field: 'created_at', op: 'last_days', value: 1.5 }] }] })).toHaveProperty('error')
    expect(cleanDefinition({ groups: Array.from({ length: 11 }, () => ({ rules: [] })) })).toHaveProperty('error')
  })
  it('activity fields need a known kind', () => {
    const rule = { field: `activity:${ACT}`, op: 'gt', value: 3 }
    expect(cleanDefinition({ groups: [{ rules: [rule] }] })).toHaveProperty('error')
    expect(cleanDefinition({ groups: [{ rules: [rule] }] }, { [ACT]: 'count' })).toHaveProperty('definition')
    expect(cleanDefinition({ groups: [{ rules: [{ ...rule, op: 'is_true' }] }] }, { [ACT]: 'count' })).toHaveProperty('error')
  })
  it('knows what data to load', () => {
    const d = def([{ op: 'and', rules: [{ field: 'calls_total', op: 'gt', value: 1 }, { field: `custom:${CF}`, op: 'empty', value: null }] }])
    expect([...sourcesOf(d)].sort()).toEqual(['calls', 'custom', 'lead'])
  })
})

describe('saved filters', () => {
  it('need a name and a condition', () => {
    const d = { groups: [{ rules: [{ field: 'name', op: 'not_empty' }] }] }
    expect(cleanSavedInput({ name: '  Hot leads ', definition: d }, {})).toMatchObject({ input: { name: 'Hot leads' } })
    expect(cleanSavedInput({ name: '', definition: d }, {})).toHaveProperty('error')
    expect(cleanSavedInput({ name: 'x', definition: { groups: [] } }, {})).toHaveProperty('error')
    expect(cleanSavedInput({ shared: true }, {}, true)).toEqual({ input: { shared: true } })
  })
})

describe('csvCell', () => {
  it('quotes and defuses formulas', () => {
    expect(csvCell('Ana')).toBe('Ana')
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('+8801711')).toBe("'+8801711")
    expect(csvCell(null)).toBe('')
  })
})
