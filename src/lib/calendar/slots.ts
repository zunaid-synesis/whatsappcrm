/**
 * Free booking slots: the host's weekly hours and days off (in the
 * host's time zone), minus notice, horizon and busy times (with
 * buffers). Pure, so it is easy to test; DST-safe via zonedToUtc.
 */
import type { DateOverride, WeeklyHours } from './availability'
import { addDays, localDate, minutesOf, weekdayOf, zonedToUtc, hhmm } from './tz'

export interface SlotRules {
  timezone: string
  weekly_hours: WeeklyHours
  date_overrides: DateOverride[]
  duration_min: number
  slot_step_min: number
  buffer_before_min: number
  buffer_after_min: number
  min_notice_min: number
  max_days_ahead: number
}

export interface BusyInterval {
  start: number // epoch ms
  end: number
}

const MIN = 60_000
const DAY = 24 * 60 * MIN

/**
 * Slot start instants (epoch ms, ascending) between `fromMs` and `toMs`.
 * `now` is when the guest is looking; `busy` are the host's existing
 * meetings / external busy times.
 */
export function computeSlots(
  rules: SlotRules,
  busy: BusyInterval[],
  fromMs: number,
  toMs: number,
  now: number,
): number[] {
  const earliest = Math.max(fromMs, now + rules.min_notice_min * MIN)
  const horizon = Math.min(toMs, now + rules.max_days_ahead * DAY)
  if (horizon <= earliest) return []

  const overrides = new Map(rules.date_overrides.map((o) => [o.date, o.ranges]))
  const sortedBusy = [...busy].sort((a, b) => a.start - b.start)
  const bb = rules.buffer_before_min * MIN
  const ba = rules.buffer_after_min * MIN
  const dur = rules.duration_min * MIN
  const step = Math.max(5, rules.slot_step_min) * MIN

  const out: number[] = []
  // Walk host-local days covering the window (one day of slack on each
  // side for zone differences).
  let day = localDate(earliest - DAY, rules.timezone)
  const lastDay = localDate(horizon + DAY, rules.timezone)
  let guard = 0
  while (day <= lastDay && guard++ < 400) {
    const ranges = overrides.get(day) ?? rules.weekly_hours[String(weekdayOf(day)) as keyof WeeklyHours] ?? []
    for (const r of ranges) {
      const rangeStart = zonedToUtc(day, r.start, rules.timezone)
      const rangeEnd = r.end === '24:00' ? zonedToUtc(addDays(day, 1), '00:00', rules.timezone) : zonedToUtc(day, r.end, rules.timezone)
      // Step on the local clock from the range start (keeps :00/:30 after DST).
      const startMin = minutesOf(r.start)
      for (let m = startMin; ; m += step / MIN) {
        const s = m >= 24 * 60 ? zonedToUtc(addDays(day, 1), hhmm(m - 24 * 60), rules.timezone) : zonedToUtc(day, hhmm(m), rules.timezone)
        if (s + dur > rangeEnd) break
        if (s < rangeStart || s < earliest) continue
        if (s >= horizon) break
        if (!overlapsBusy(s - bb, s + dur + ba, sortedBusy)) out.push(s)
      }
    }
    day = addDays(day, 1)
  }
  return Array.from(new Set(out)).sort((a, b) => a - b)
}

function overlapsBusy(start: number, end: number, busy: BusyInterval[]): boolean {
  for (const b of busy) {
    if (b.start >= end) return false
    if (b.end > start) return true
  }
  return false
}

/** True when `startMs` is one of the free slots (re-check at booking time). */
export function isSlotAvailable(rules: SlotRules, busy: BusyInterval[], startMs: number, now: number): boolean {
  return computeSlots(rules, busy, startMs - MIN, startMs + MIN, now).includes(startMs)
}
