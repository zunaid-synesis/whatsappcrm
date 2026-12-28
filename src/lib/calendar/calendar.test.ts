import { describe, expect, it } from 'vitest'
import { addDays, localDate, weekdayOf, zonedToUtc } from './tz'
import { computeSlotGrid, computeSlots, isSlotAvailable, type SlotRules } from './slots'
import { DEFAULT_MEETING_TYPE, isValidPageSlug, slugify, validateBookingPage } from './availability'
import { buildIcs, escapeIcsText, googleCalendarLink } from './ics'
import { validateGuest } from './booking'
import { layoutLanes } from '@/components/calendar/types'

const H = 3600_000

describe('tz', () => {
  it('converts wall time to UTC across zones', () => {
    expect(new Date(zonedToUtc('2026-03-02', '09:00', 'Asia/Dhaka')).toISOString()).toBe('2026-03-02T03:00:00.000Z')
    expect(new Date(zonedToUtc('2026-01-15', '09:00', 'America/New_York')).toISOString()).toBe('2026-01-15T14:00:00.000Z')
    expect(new Date(zonedToUtc('2026-07-15', '09:00', 'America/New_York')).toISOString()).toBe('2026-07-15T13:00:00.000Z')
  })
  it('moves a time inside a DST gap forward', () => {
    // 02:30 doesn't exist on 2026-03-08 in New York.
    const ms = zonedToUtc('2026-03-08', '02:30', 'America/New_York')
    expect(new Date(ms).toISOString()).toBe('2026-03-08T07:30:00.000Z')
  })
  it('does date arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(weekdayOf('2026-12-24')).toBe(4)
    expect(localDate(Date.parse('2026-12-24T20:00:00Z'), 'Asia/Dhaka')).toBe('2026-12-25')
  })
})

const rules = (patch: Partial<SlotRules> = {}): SlotRules => ({
  timezone: 'Asia/Dhaka',
  weekly_hours: { '1': [{ start: '09:00', end: '12:00' }] }, // Mondays 9–12
  date_overrides: [],
  duration_min: 30,
  slot_step_min: 30,
  buffer_before_min: 0,
  buffer_after_min: 0,
  min_notice_min: 0,
  max_days_ahead: 60,
  ...patch,
})
// Sunday 2026-03-01 00:00 Dhaka
const NOW = Date.parse('2026-02-28T18:00:00Z')
const MON_9 = Date.parse('2026-03-02T03:00:00Z') // Monday 09:00 Dhaka

describe('computeSlots', () => {
  const week = [NOW, NOW + 7 * 24 * H] as const

  it('lists slots inside weekly hours in the host zone', () => {
    const s = computeSlots(rules(), [], ...week, NOW)
    expect(s.map((x) => new Date(x).toISOString())).toEqual([
      '2026-03-02T03:00:00.000Z',
      '2026-03-02T03:30:00.000Z',
      '2026-03-02T04:00:00.000Z',
      '2026-03-02T04:30:00.000Z',
      '2026-03-02T05:00:00.000Z',
      '2026-03-02T05:30:00.000Z',
    ])
  })
  it('skips busy times including buffers', () => {
    const busy = [{ start: MON_9 + H, end: MON_9 + 1.5 * H }] // 10:00–10:30
    const s = computeSlots(rules({ buffer_after_min: 15 }), busy, ...week, NOW)
    const times = s.map((x) => (x - MON_9) / H)
    // 09:30 would end 10:00 + 15 min buffer → overlaps 10:00; 10:00 itself busy.
    expect(times).toEqual([0, 1.5, 2, 2.5])
  })
  it('marks taken slots busy in the full grid', () => {
    const busy = [{ start: MON_9 + H, end: MON_9 + 1.5 * H }] // 10:00–10:30
    const grid = computeSlotGrid(rules({ buffer_after_min: 15 }), busy, ...week, NOW)
    expect(grid.map((g) => [(g.start - MON_9) / H, g.busy])).toEqual([
      [0, false],
      [0.5, true],
      [1, true],
      [1.5, false],
      [2, false],
      [2.5, false],
    ])
    // The free list is the grid's free slots.
    expect(computeSlots(rules({ buffer_after_min: 15 }), busy, ...week, NOW)).toEqual(grid.filter((g) => !g.busy).map((g) => g.start))
  })
  it('respects minimum notice and horizon', () => {
    const now = MON_9 + 1.2 * H // 10:12
    expect(computeSlots(rules({ min_notice_min: 30 }), [], now, now + 24 * H, now).map((x) => (x - MON_9) / H)).toEqual([1, 1.5, 2, 2.5].filter((h) => h >= 1.7))
    expect(computeSlots(rules({ max_days_ahead: 2 }), [], ...week, NOW)).toHaveLength(6)
    expect(computeSlots(rules({ max_days_ahead: 1 }), [], NOW + 2 * 24 * H, NOW + 9 * 24 * H, NOW)).toEqual([])
  })
  it('honours days off and special hours', () => {
    expect(computeSlots(rules({ date_overrides: [{ date: '2026-03-02', ranges: [] }] }), [], ...week, NOW)).toEqual([])
    const special = computeSlots(rules({ date_overrides: [{ date: '2026-03-03', ranges: [{ start: '14:00', end: '15:00' }] }] }), [], ...week, NOW)
    expect(special).toHaveLength(8)
  })
  it('handles a DST change in the host zone', () => {
    const r = rules({ timezone: 'America/New_York', weekly_hours: { '0': [{ start: '09:00', end: '10:00' }], '1': [{ start: '09:00', end: '10:00' }] } })
    const now = Date.parse('2026-03-06T00:00:00Z')
    const s = computeSlots(r, [], now, now + 4 * 24 * H, now).map((x) => new Date(x).toISOString())
    // Sunday 8 March is the switch: 09:00 EDT = 13:00Z; Monday also 13:00Z.
    expect(s).toEqual([
      '2026-03-08T13:00:00.000Z',
      '2026-03-08T13:30:00.000Z',
      '2026-03-09T13:00:00.000Z',
      '2026-03-09T13:30:00.000Z',
    ])
  })
  it('re-checks a single slot', () => {
    expect(isSlotAvailable(rules(), [], MON_9, NOW)).toBe(true)
    expect(isSlotAvailable(rules(), [], MON_9 + 10 * 60_000, NOW)).toBe(false) // not on the grid
    expect(isSlotAvailable(rules(), [{ start: MON_9, end: MON_9 + 0.5 * H }], MON_9, NOW)).toBe(false)
  })
})

describe('validateBookingPage', () => {
  const base = {
    slug: 'zunaid',
    title: 'Demo',
    enabled: true,
    timezone: 'Asia/Dhaka',
    weekly_hours: { '1': [{ start: '09:00', end: '17:00' }] },
    date_overrides: [],
    fixed_meeting_url: 'https://meet.example.com/room',
    meeting_types: [DEFAULT_MEETING_TYPE],
  }
  it('accepts a good page', () => {
    const v = validateBookingPage(base)
    expect(v.ok).toBe(true)
  })
  it.each([
    [{ slug: 'ab' }, 'Link name'],
    [{ slug: 'manage' }, 'Link name'],
    [{ timezone: 'Nowhere/City' }, 'time zone'],
    [{ fixed_meeting_url: 'javascript:alert(1)' }, 'https://'],
    [{ weekly_hours: { '1': [{ start: '17:00', end: '09:00' }] } }, 'Weekly hours'],
    [{ weekly_hours: { '1': [{ start: '09:00', end: '12:00' }, { start: '11:00', end: '13:00' }] } }, 'Weekly hours'],
    [{ meeting_types: [] }, 'meeting types'],
    [{ meeting_types: [DEFAULT_MEETING_TYPE, DEFAULT_MEETING_TYPE] }, 'unique'],
    [{ meeting_types: [{ ...DEFAULT_MEETING_TYPE, duration_min: 2 }] }, 'durations'],
  ])('rejects %o', (patch, msg) => {
    const v = validateBookingPage({ ...base, ...patch })
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.error).toContain(msg)
  })
  it('slugifies names', () => {
    expect(slugify('Zunaid Ahmed!')).toBe('zunaid-ahmed')
    expect(isValidPageSlug('zunaid-ahmed')).toBe(true)
    expect(isValidPageSlug('-bad')).toBe(false)
  })
})

describe('validateGuest', () => {
  const type = { require_email: false, ask_company: true }
  it('cleans a good guest', () => {
    const v = validateGuest({ name: ' Rahim ', phone: '+880 1712-345678', email: '', company: 'Acme', timezone: 'Asia/Dhaka' }, type)
    expect(v).toEqual({ ok: true, value: { name: 'Rahim', phone: '+8801712345678', email: null, company: 'Acme', notes: null, timezone: 'Asia/Dhaka' } })
  })
  it('rejects missing or bad fields', () => {
    expect(validateGuest({ name: 'R', phone: '+8801712345678' }, type).ok).toBe(false)
    expect(validateGuest({ name: 'Rahim', phone: '123' }, type).ok).toBe(false)
    expect(validateGuest({ name: 'Rahim', phone: '+8801712345678', email: 'nope' }, type).ok).toBe(false)
    expect(validateGuest({ name: 'Rahim', phone: '+8801712345678' }, { ...type, require_email: true }).ok).toBe(false)
  })
})

describe('ics', () => {
  it('builds a valid calendar with escaping and folding', () => {
    const text = buildIcs([
      { uid: 'a@x', start: MON_9, end: MON_9 + H, title: 'Demo; with, Rahim', description: 'Line 1\nLine 2 ' + 'x'.repeat(100), url: 'https://meet' },
    ])
    expect(text).toContain('BEGIN:VCALENDAR\r\n')
    expect(text).toContain('DTSTART:20260302T030000Z')
    expect(text).toContain('SUMMARY:Demo\\; with\\, Rahim')
    expect(text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true)
    expect(escapeIcsText('a\\b')).toBe('a\\\\b')
  })
  it('makes a Google link', () => {
    expect(googleCalendarLink({ uid: 'x', start: MON_9, end: MON_9 + H, title: 'Demo' })).toContain('dates=20260302T030000Z%2F20260302T040000Z')
  })
})

describe('layoutLanes', () => {
  it('puts overlapping meetings side by side', () => {
    const l = layoutLanes([
      { id: 'a', start: 0, end: 10 },
      { id: 'b', start: 5, end: 15 },
      { id: 'c', start: 20, end: 30 },
    ])
    expect(l.get('a')).toEqual({ lane: 0, lanes: 2 })
    expect(l.get('b')).toEqual({ lane: 1, lanes: 2 })
    expect(l.get('c')).toEqual({ lane: 0, lanes: 1 })
  })
})
