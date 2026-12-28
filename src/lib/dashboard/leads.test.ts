import { describe, expect, it } from 'vitest'
import { leadsOverview, periodBuckets, type LeadRow, type StageRow } from './leads'

const tz = 'UTC'
const now = Date.parse('2026-12-28T12:00:00Z')
const stages: StageRow[] = [
  { id: 's-new', name: 'New', color: '#3b82f6', position: 0, kind: 'open' },
  { id: 's-won', name: 'Qualified', color: '#22c55e', position: 2, kind: 'won' },
  { id: 's-lost', name: 'Not interested', color: '#6b7280', position: 3, kind: 'lost' },
]
const lead = (o: Partial<LeadRow>): LeadRow => ({
  id: Math.random().toString(36),
  owner_id: 'a',
  stage_id: 's-new',
  source: 'manual',
  deal_id: null,
  follow_up_at: null,
  stage_changed_at: '2026-12-01T00:00:00Z',
  last_activity_at: '2026-12-28T10:00:00Z',
  created_at: '2026-12-01T00:00:00Z',
  ...o,
})

describe('periodBuckets', () => {
  it('today is 24 hours, compared with yesterday', () => {
    const b = periodBuckets(1, tz, now)
    expect(b.unit).toBe('hour')
    expect(b.starts).toHaveLength(24)
    expect(new Date(b.starts[0]).toISOString()).toBe('2026-12-28T00:00:00.000Z')
    expect(new Date(b.prevStart).toISOString()).toBe('2026-12-27T00:00:00.000Z')
  })
  it('7 days ends today, compared with the 7 before', () => {
    const b = periodBuckets(7, tz, now)
    expect(b.starts).toHaveLength(7)
    expect(new Date(b.starts[0]).toISOString()).toBe('2026-12-22T00:00:00.000Z')
    expect(new Date(b.prevStart).toISOString()).toBe('2026-12-15T00:00:00.000Z')
  })
})

describe('leadsOverview', () => {
  const leads = [
    lead({ created_at: '2026-12-27T09:00:00Z', source: 'facebook' }),
    lead({ created_at: '2026-12-28T09:00:00Z', source: 'facebook', owner_id: null }),
    lead({ created_at: '2026-12-18T09:00:00Z' }), // previous period
    lead({ stage_id: 's-won', stage_changed_at: '2026-12-26T09:00:00Z', owner_id: 'b' }),
    lead({ stage_id: 's-lost', stage_changed_at: '2026-12-25T09:00:00Z' }),
    lead({ deal_id: 'd1', stage_changed_at: '2026-12-20T09:00:00Z' }), // won, previous period
    lead({ follow_up_at: '2026-12-28T08:00:00Z' }), // overdue
    lead({ follow_up_at: '2026-12-28T20:00:00Z', last_activity_at: '2026-12-01T00:00:00Z' }), // due today, stale
  ]
  const calls = [
    { user_id: 'a', lead_id: null, connected: true, started_at: '2026-12-28T10:00:00Z' },
    { user_id: 'b', lead_id: null, connected: false, started_at: '2026-12-27T10:00:00Z' },
    { user_id: 'a', lead_id: null, connected: true, started_at: '2026-12-16T10:00:00Z' },
  ]
  const o = leadsOverview(leads, stages, calls, { days: 7, tz, now })

  it('counts new, won, win rate and calls against the previous period', () => {
    expect(o.kpis.newLeads.value).toBe(2)
    expect(o.kpis.newLeads.previous).toBe(1)
    expect(o.kpis.newLeads.change.trend).toBe('up')
    expect(o.kpis.won.value).toBe(1)
    expect(o.kpis.won.previous).toBe(1)
    expect(o.kpis.winRate.value).toBe(0.5)
    expect(o.kpis.winRate.previous).toBe(1)
    expect(o.kpis.calls.value).toBe(2)
    expect(o.kpis.calls.previous).toBe(1)
  })
  it('open leads, follow-ups and attention', () => {
    expect(o.open).toBe(5)
    expect(o.followUps).toEqual({ overdue: 1, today: 1 })
    expect(o.attention).toEqual({ unassigned: 1, overdue: 1, stale: 1 })
  })
  it('series, stages and sources', () => {
    expect(o.series).toHaveLength(7)
    expect(o.series[5]).toMatchObject({ created: 1 })
    expect(o.series[6]).toMatchObject({ created: 1 })
    expect(o.series[4]).toMatchObject({ won: 1 })
    expect(o.stages.map((s) => [s.name, s.count])).toEqual([['New', 6], ['Qualified', 1], ['Not interested', 1]])
    expect(o.sources).toEqual([{ source: 'facebook', count: 2 }])
  })
  it('per agent: open, calls, connected, won, overdue', () => {
    const a = o.team.find((m) => m.user_id === 'a')!
    const b = o.team.find((m) => m.user_id === 'b')!
    expect(b).toMatchObject({ won: 1, calls: 1, connected: 0, open: 0 })
    expect(a).toMatchObject({ calls: 1, connected: 1, overdue: 1, open: 4 })
    expect(o.team[0].user_id).toBe('b')
  })
  it('handles no data', () => {
    const e = leadsOverview([], stages, [], { days: 30, tz, now })
    expect(e.kpis.winRate.value).toBeNull()
    expect(e.series).toHaveLength(30)
    expect(e.team).toEqual([])
  })
})
