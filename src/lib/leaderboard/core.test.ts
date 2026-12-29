import { describe, expect, it } from 'vitest'
import { buildBoard, cleanIncentive, cleanTarget, periodRange, targetFor, type Target } from './core'

describe('periodRange', () => {
  const now = Date.parse('2026-12-31T10:00:00Z') // a Thursday
  it('today, this week from Monday, this month', () => {
    expect(periodRange('day', 'UTC', now)).toMatchObject({ from: '2026-12-31', to: '2026-12-31' })
    expect(periodRange('week', 'UTC', now)).toMatchObject({ from: '2026-12-28', to: '2027-01-03' })
    const m = periodRange('month', 'UTC', now)
    expect(m).toMatchObject({ from: '2026-12-01', to: '2026-12-31' })
    expect(m.end).toBe(Date.parse('2027-01-01T00:00:00Z'))
  })
  it('follows the time zone', () => {
    expect(periodRange('day', 'Asia/Dhaka', Date.parse('2026-12-31T20:00:00Z')).from).toBe('2027-01-01')
    expect(periodRange('day', 'Asia/Dhaka', now).start).toBe(Date.parse('2026-12-30T18:00:00Z'))
  })
})

describe('buildBoard', () => {
  const agents = new Map([['a', 'Ana'], ['b', 'Bo'], ['c', 'Cy']])
  const leads = [
    { owner_id: 'a', won: true, value: 100, currency: 'BDT' },
    { owner_id: 'a', won: false, value: null, currency: null },
    { owner_id: 'b', won: true, value: 500, currency: null },
    { owner_id: 'b', won: true, value: 50, currency: 'USD' },
    { owner_id: 'x', won: true, value: 999, currency: null },
  ]
  const calls = [
    { user_id: 'c', connected: true },
    { user_id: 'c', connected: false },
    { user_id: 'a', connected: true },
  ]
  it('counts per agent and ranks on the chosen metric', () => {
    const won = buildBoard(agents, leads, calls, 'BDT', 'won')
    expect(won.map((r) => [r.name, r.rank])).toEqual([['Bo', 1], ['Ana', 2], ['Cy', 3]])
    const bo = won[0]
    expect(bo).toMatchObject({ won: 2, value: 500, other_currency: 1, win_rate: 1 })
    expect(won[1]).toMatchObject({ won: 1, lost: 1, value: 100, win_rate: 0.5, calls: 1 })
    expect(buildBoard(agents, leads, calls, 'BDT', 'calls')[0].name).toBe('Cy')
    expect(buildBoard(agents, leads, calls, 'BDT', 'win_rate').map((r) => r.name)).toEqual(['Bo', 'Ana', 'Cy'])
  })
  it('ties share a rank', () => {
    const r = buildBoard(new Map([['a', 'A'], ['b', 'B']]), [], [], 'USD', 'won')
    expect(r.map((x) => x.rank)).toEqual([1, 1])
  })
})

describe('targets and incentives', () => {
  const targets: Target[] = [
    { id: '1', metric: 'won', period: 'month', user_id: null, target: 10 },
    { id: '2', metric: 'won', period: 'month', user_id: 'a', target: 15 },
  ]
  it('a person’s own target wins over everyone’s', () => {
    expect(targetFor(targets, 'won', 'month', 'a')).toBe(15)
    expect(targetFor(targets, 'won', 'month', 'b')).toBe(10)
    expect(targetFor(targets, 'calls', 'month', 'b')).toBeNull()
  })
  it('checks input', () => {
    expect(cleanTarget({ metric: 'won', period: 'week', target: 5 })).toEqual({ metric: 'won', period: 'week', user_id: null, target: 5 })
    expect(cleanTarget({ metric: 'won', period: 'week', target: 2.5 })).toHaveProperty('error')
    expect(cleanTarget({ metric: 'value', period: 'week', target: 2.555 })).toMatchObject({ target: 2.56 })
    expect(cleanTarget({ metric: 'win_rate', period: 'week', target: 1 })).toHaveProperty('error')
    expect(cleanTarget({ metric: 'won', period: 'year', target: 1 })).toHaveProperty('error')
    expect(cleanTarget({ metric: 'won', period: 'day', target: 0 })).toHaveProperty('error')
    expect(cleanIncentive({ title: ' Bonus ', description: '', metric: 'won', period: 'month' })).toEqual({ title: 'Bonus', description: null, metric: 'won', period: 'month', active: true })
    expect(cleanIncentive({ title: '' })).toHaveProperty('error')
    expect(cleanIncentive({ title: 'x', metric: 'bad' })).toHaveProperty('error')
  })
})
