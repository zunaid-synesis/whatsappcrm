import { describe, expect, it } from 'vitest'
import { addDays, countByDay, dayIn, midnightUtc, parseSignupQuery } from './core'

describe('accounts created', () => {
  it('works in the viewer time zone', () => {
    expect(midnightUtc('2026-12-29', 'Asia/Dhaka')).toBe('2026-12-28T18:00:00.000Z')
    expect(midnightUtc('2026-07-01', 'America/New_York')).toBe('2026-07-01T04:00:00.000Z')
    expect(dayIn('2026-12-29T09:31:00Z', 'Asia/Dhaka')).toBe('2026-12-29')
    expect(dayIn('2026-12-29T19:00:00Z', 'Asia/Dhaka')).toBe('2026-12-30')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('defaults to the last 30 days and caps the range at a year', () => {
    const now = Date.parse('2026-12-30T04:00:00Z')
    expect(parseSignupQuery(new URLSearchParams('tz=Asia/Dhaka'), now)).toMatchObject({ from: '2026-12-01', to: '2026-12-30', tz: 'Asia/Dhaka', source: '', page: 0 })
    expect(parseSignupQuery(new URLSearchParams('from=2020-01-01&to=2026-12-30&tz=bad&source=x'), now)).toMatchObject({ from: '2025-12-30', tz: 'UTC', source: '' })
    expect(parseSignupQuery(new URLSearchParams('from=2026-12-10&to=2026-12-01'), now)).toMatchObject({ from: '2026-12-01', to: '2026-12-10' })
  })

  it('counts every day, zeros included', () => {
    const days = countByDay(['2026-12-29T09:31:00Z', '2026-12-29T10:00:00Z', '2026-12-27T20:00:00Z'], { from: '2026-12-27', to: '2026-12-29', tz: 'Asia/Dhaka' })
    expect(days).toEqual([{ day: '2026-12-27', count: 0 }, { day: '2026-12-28', count: 1 }, { day: '2026-12-29', count: 2 }])
  })
})
