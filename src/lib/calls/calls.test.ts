import { describe, expect, it } from 'vitest'
import { callStats, callSummary, cleanOutcomes, followUpPreset, outcomeKey, storedOutcomes } from './core'
import { morningPush } from '@/lib/calendar/digest'

describe('call outcomes', () => {
  it('validates and keys the list', () => {
    expect(cleanOutcomes([])).toEqual({ error: expect.any(String) })
    expect(cleanOutcomes([{ label: '' }])).toEqual({ error: expect.any(String) })
    expect(cleanOutcomes([{ label: 'Busy' }, { label: 'busy' }])).toEqual({ error: expect.any(String) })
    expect(cleanOutcomes(Array.from({ length: 13 }, (_, i) => ({ label: `O${i}` })))).toEqual({ error: expect.any(String) })
    expect(cleanOutcomes([{ key: 'no_answer', label: 'No answer' }, { label: 'Demo booked!', connected: true, positive: true }, { key: 'no_answer', label: 'Again' }])).toEqual({
      outcomes: [
        { key: 'no_answer', label: 'No answer', connected: false, positive: false, unreachable: true },
        { key: 'demo_booked', label: 'Demo booked!', connected: true, positive: true, unreachable: false },
        { key: 'again', label: 'Again', connected: false, positive: false, unreachable: true },
      ],
    })
    expect(outcomeKey('Busy', new Set(['busy', 'busy_2']))).toBe('busy_3')
    expect(outcomeKey('দেখা হবে', new Set())).toBe('outcome')
  })

  it('falls back to the defaults', () => {
    const o = storedOutcomes(null, { no_answer: 'No contesta' })
    expect(o).toHaveLength(6)
    expect(o[0]).toEqual({ key: 'no_answer', label: 'No contesta', connected: false, positive: false, unreachable: true })
    expect(o.find((x) => x.key === 'interested')).toMatchObject({ connected: true, positive: true })
    expect(storedOutcomes([{ label: 'Only one' }], {})).toEqual([{ key: 'only_one', label: 'Only one', connected: false, positive: false, unreachable: true }])
  })
})

describe('follow-ups', () => {
  it('builds the shortcuts in local time', () => {
    const now = new Date(2026, 11, 24, 15, 20)
    expect(followUpPreset('1h', now).getHours()).toBe(16)
    const tm = followUpPreset('tomorrow', now)
    expect([tm.getDate(), tm.getHours(), tm.getMinutes()]).toEqual([25, 10, 0])
    expect(followUpPreset('week', now).getDate()).toBe(31)
  })
})

describe('stats and text', () => {
  it('counts per agent', () => {
    const rows = [
      { user_id: 'a', connected: true, positive: true, logged_at: 'x' },
      { user_id: 'a', connected: false, positive: false, logged_at: 'x' },
      { user_id: 'b', connected: null, positive: null, logged_at: null },
      { user_id: null, connected: true, positive: true, logged_at: 'x' },
    ]
    expect(callStats(rows)).toEqual([
      { user_id: 'a', calls: 2, connected: 1, positive: 1, unlogged: 0 },
      { user_id: 'b', calls: 1, connected: 0, positive: 0, unlogged: 1 },
    ])
  })
  it('writes the note line', () => {
    expect(callSummary('Interested', ' wants a demo ')).toBe('📞 Interested: wants a demo')
    expect(callSummary(null, null)).toBe('📞 Called')
  })
  it('builds the morning push with follow-ups', () => {
    expect(morningPush([], [], 'UTC')).toBeNull()
    expect(morningPush([], ['Rahim', 'Karim'], 'UTC')).toEqual({ title: '2 follow-ups today', body: 'Follow up: Rahim, Karim' })
    const p = morningPush([{ starts_at: '2026-12-24T09:00:00Z', contact_name: 'Ann', company: null, title: 'Demo' }], ['Rahim'], 'UTC')
    expect(p?.title).toBe('1 meeting and 1 follow-up today')
    expect(p?.body).toContain('Follow up: Rahim')
  })
})
