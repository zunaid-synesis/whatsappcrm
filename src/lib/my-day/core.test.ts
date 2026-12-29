import { describe, expect, it } from 'vitest'
import { buildDayPrompt, cleanSummary, hasDayFacts, rankCallFirst, scoreLead, type DayFacts, type RankLead } from './core'

const H = 3_600_000
const dayStart = Date.parse('2026-12-29T00:00:00Z')
const dayEnd = dayStart + 24 * H
const now = dayStart + 9 * H
const base: RankLead = { id: 'x', follow_up_at: null, assigned_at: '2026-11-01T00:00:00Z', last_activity_at: new Date(now - H).toISOString(), value: null, calls: 3, last_call_at: '2026-12-20T10:00:00Z', last_connected: true }

describe('scoreLead / rankCallFirst', () => {
  it('puts overdue follow-ups first, then due today, then new leads', () => {
    const leads: RankLead[] = [
      { ...base, id: 'new', calls: 0, last_call_at: null, assigned_at: new Date(now - 2 * H).toISOString() },
      { ...base, id: 'due', follow_up_at: new Date(now + 3 * H).toISOString() },
      { ...base, id: 'late', follow_up_at: new Date(now - 30 * H).toISOString() },
      { ...base, id: 'calm' },
    ]
    const r = rankCallFirst(leads, now, dayStart, dayEnd)
    expect(r.map((x) => x.id)).toEqual(['late', 'due', 'new'])
    expect(r[0].reasons).toContain('overdue')
    expect(r[2].reasons).toContain('new_today')
  })
  it('leaves out anyone already called today and flags missed calls to retry', () => {
    const called = scoreLead({ ...base, follow_up_at: new Date(now - H).toISOString(), last_call_at: new Date(now - H).toISOString() }, now, dayStart, dayEnd)
    expect(called.reasons).toContain('called_today')
    expect(rankCallFirst([{ ...base, id: 'c', follow_up_at: new Date(now - H).toISOString(), last_call_at: new Date(now - H).toISOString() }], now, dayStart, dayEnd)).toEqual([])
    expect(scoreLead({ ...base, last_connected: false }, now, dayStart, dayEnd).reasons).toContain('retry')
  })
  it('marks old never-called leads and high value', () => {
    const s = scoreLead({ ...base, calls: 0, last_call_at: null, value: 50_000, last_activity_at: '2026-12-01T00:00:00Z' }, now, dayStart, dayEnd)
    expect(s.reasons).toEqual(expect.arrayContaining(['never_called', 'stale', 'valuable']))
  })
})

describe('buildDayPrompt', () => {
  const facts: DayFacts = {
    day: '2026-12-29',
    agent_name: 'Sam',
    meetings: [{ starts_at: '2026-12-29T10:30:00Z', title: 'Demo', contact_name: 'Ana', company: 'Acme' }],
    tasks: [{ description: 'Send quote', type: 'Email', due_at: '2026-12-28T10:00:00Z', overdue: true, lead_name: 'Bo', priority: 'high' }],
    new_leads: [{ name: 'Cy', source: 'facebook' }],
    pending_count: 4,
    open_leads: 20,
    call_first: [{ name: 'Bo', company: null, stage: 'Contacted', reasons: ['overdue'], app: ['Signed up: yes'] }],
  }
  it('gives facts only, in order, in the chosen language', () => {
    const p = buildDayPrompt(facts, 'Spanish', 'UTC')
    expect(p.system).toContain('Write in Spanish')
    expect(p.user).toContain('10:30 Demo with Ana (Acme)')
    expect(p.user).toContain('1 (1 overdue)')
    expect(p.user).toContain('1. Bo, Contacted: follow-up overdue; app: Signed up: yes')
    expect(p.user).toContain('Leads never called: 4')
  })
  it('knows an empty day and cleans markdown', () => {
    expect(hasDayFacts(facts)).toBe(true)
    expect(hasDayFacts({ ...facts, meetings: [], tasks: [], new_leads: [], call_first: [], pending_count: 0 })).toBe(false)
    expect(cleanSummary('## Plan\n**Call Bo**\n\n\n\nTip: x')).toBe('Plan\nCall Bo\n\nTip: x')
  })
})
