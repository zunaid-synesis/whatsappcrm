import { describe, expect, it } from 'vitest'
import { activityTiles, cleanTiles, DEFAULT_TILES, formatSeconds, parseLogFilters, type ActivityCallRow } from './activity'
import { cleanOutcomes, type CallOutcome } from './core'

const outcomes: CallOutcome[] = [
  { key: 'no_answer', label: 'No answer', connected: false, positive: false, unreachable: true },
  { key: 'interested', label: 'Interested', connected: true, positive: true, unreachable: false },
  { key: 'wrong_number', label: 'Wrong number', connected: false, positive: false, unreachable: false },
]
const row = (o: Partial<ActivityCallRow>): ActivityCallRow => ({ user_id: 'a', outcome: null, connected: null, positive: null, logged_at: '2026-12-29T10:00:00Z', follow_up_at: null, duration_seconds: null, ...o })

describe('activityTiles', () => {
  it('counts per agent with the current outcome settings', () => {
    const { agents, team } = activityTiles(
      [
        row({ outcome: 'no_answer' }),
        row({ outcome: 'interested', duration_seconds: 120, follow_up_at: '2026-12-30T10:00:00Z' }),
        row({ outcome: 'wrong_number' }),
        row({ logged_at: null }),
        row({ user_id: 'b', outcome: 'interested', duration_seconds: 60 }),
        // An outcome deleted since: what was stored at the time counts.
        row({ user_id: 'b', outcome: 'gone', connected: false }),
      ],
      outcomes,
      { a: 2, c: 1 },
    )
    const a = agents.find((x) => x.user_id === 'a')!.values
    expect(a).toMatchObject({ attempted: 4, connected: 1, unreachable: 1, interested: 1, not_logged: 1, follow_ups_set: 1, follow_ups_due: 2, connect_rate: 25, talk_time: 120, avg_call: 120 })
    const b = agents.find((x) => x.user_id === 'b')!.values
    expect(b).toMatchObject({ attempted: 2, connected: 1, unreachable: 1 })
    expect(agents.find((x) => x.user_id === 'c')!.values.follow_ups_due).toBe(1)
    expect(team).toMatchObject({ attempted: 6, connected: 2, unreachable: 2, follow_ups_due: 3, connect_rate: 33, talk_time: 180, avg_call: 90 })
  })
})

describe('cleanTiles', () => {
  it('drops unknown and repeated tiles; empty means the defaults', () => {
    expect(cleanTiles(['talk_time', 'bogus', 'talk_time', 'attempted'])).toEqual(['talk_time', 'attempted'])
    expect(cleanTiles(null)).toEqual(DEFAULT_TILES)
    expect(cleanTiles([])).toEqual(DEFAULT_TILES)
  })
})

describe('outcomes: unreachable', () => {
  it('outcomes saved before CC6 count as unreachable when not connected', () => {
    const r = cleanOutcomes([{ key: 'busy', label: 'Busy', connected: false }, { key: 'yes', label: 'Yes', connected: true }])
    expect('outcomes' in r && r.outcomes.map((o) => o.unreachable)).toEqual([true, false])
  })
  it('a connected outcome is never unreachable', () => {
    const r = cleanOutcomes([{ label: 'Odd', connected: true, unreachable: true }])
    expect('outcomes' in r && r.outcomes[0].unreachable).toBe(false)
  })
})

describe('call log filters', () => {
  it('reads good values and ignores bad ones', () => {
    const f = parseLogFilters(new URLSearchParams('from=2026-12-01&to=nope&agent=me&outcome=no_answer&direction=inbound&recording=1&reviewed=0&q=  ana(,) '))
    expect(f).toEqual({ from: '2026-12-01', to: null, agent: 'me', outcome: 'no_answer', direction: 'inbound', recording: true, unlogged: false, unreviewed: true, q: 'ana' })
    expect(parseLogFilters(new URLSearchParams('agent=drop table&outcome=Bad Key')).agent).toBeNull()
  })
})

describe('formatSeconds', () => {
  it('formats lengths', () => {
    expect(formatSeconds(42)).toBe('0:42')
    expect(formatSeconds(247)).toBe('4:07')
    expect(formatSeconds(3909)).toBe('1:05:09')
  })
})
