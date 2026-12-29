import { describe, expect, it } from 'vitest'
import { cleanTaskInput, cleanTypeInput, leadFollowUp, sortTasks, taskBucket } from './core'

describe('taskBucket', () => {
  const now = Date.parse('2026-12-29T10:00:00Z')
  it('sorts open tasks by when they are due, in the viewer time zone', () => {
    expect(taskBucket({ status: 'open', due_at: '2026-12-29T09:00:00Z' }, now, 'UTC')).toBe('overdue')
    expect(taskBucket({ status: 'open', due_at: '2026-12-29T23:00:00Z' }, now, 'UTC')).toBe('today')
    expect(taskBucket({ status: 'open', due_at: '2026-12-30T01:00:00Z' }, now, 'UTC')).toBe('upcoming')
    // 01:00 UTC on the 30th is still the 29th in New York.
    expect(taskBucket({ status: 'open', due_at: '2026-12-30T01:00:00Z' }, now, 'America/New_York')).toBe('today')
    expect(taskBucket({ status: 'open', due_at: null }, now, 'UTC')).toBe('nodate')
    expect(taskBucket({ status: 'done', due_at: '2026-12-29T09:00:00Z' }, now, 'UTC')).toBe('done')
  })
})

describe('sortTasks', () => {
  it('soonest first, then most urgent, undated last', () => {
    const base = { status: 'open' as const, done_at: null, created_at: '2026-01-01T00:00:00Z' }
    const out = sortTasks([
      { ...base, id: 'none', due_at: null, priority: 'urgent' as const },
      { ...base, id: 'late-low', due_at: '2026-12-30T00:00:00Z', priority: 'low' as const },
      { ...base, id: 'early', due_at: '2026-12-29T00:00:00Z', priority: 'normal' as const },
      { ...base, id: 'late-high', due_at: '2026-12-30T00:00:00Z', priority: 'high' as const },
    ])
    expect(out.map((t) => t.id)).toEqual(['early', 'late-high', 'late-low', 'none'])
  })
})

describe('cleanTaskInput', () => {
  it('needs a type or a description on create', () => {
    expect(cleanTaskInput({})).toHaveProperty('error')
    expect(cleanTaskInput({ description: '  Call back  ' })).toMatchObject({ task: { description: 'Call back', priority: 'normal', due_at: null } })
  })
  it('an update carries only what was sent', () => {
    expect(cleanTaskInput({ priority: 'high' }, true)).toEqual({ task: { priority: 'high' } })
  })
  it('rejects bad values', () => {
    expect(cleanTaskInput({ description: 'x', priority: 'asap' })).toHaveProperty('error')
    expect(cleanTaskInput({ description: 'x', due_at: 'tomorrow-ish' })).toHaveProperty('error')
    expect(cleanTaskInput({ description: 'x', lead_id: 'not-a-uuid' })).toHaveProperty('error')
    expect(cleanTaskInput({ description: 'x'.repeat(2001) })).toHaveProperty('error')
  })
})

describe('cleanTypeInput', () => {
  it('validates names and colors', () => {
    expect(cleanTypeInput({ name: '  Send   quote ' })).toEqual({ type: { name: 'Send quote' } })
    expect(cleanTypeInput({ name: '' })).toHaveProperty('error')
    expect(cleanTypeInput({ color: 'red' }, true)).toHaveProperty('error')
    expect(cleanTypeInput({ enabled: false }, true)).toEqual({ type: { enabled: false } })
  })
})

describe('leadFollowUp', () => {
  it('is the earliest open follow-up task', () => {
    expect(
      leadFollowUp([
        { status: 'open', source: 'follow_up', due_at: '2026-12-31T00:00:00Z' },
        { status: 'open', source: 'follow_up', due_at: '2026-12-30T00:00:00Z' },
        { status: 'done', source: 'follow_up', due_at: '2026-12-29T00:00:00Z' },
        { status: 'open', source: 'manual', due_at: '2026-12-28T00:00:00Z' },
      ]),
    ).toBe('2026-12-30T00:00:00Z')
    expect(leadFollowUp([])).toBeNull()
  })
})
