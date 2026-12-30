/** Accounts created: sign-ups from every App users source, by sign-up date. Pure. */

import { isTimeZone } from '@/lib/app-users/core'

export interface SignupQuery {
  from: string // YYYY-MM-DD, in tz
  to: string // YYYY-MM-DD, in tz, inclusive
  tz: string
  source: '' | 'mixpanel' | 'database'
  q: string
  page: number
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The calendar day of an instant in a time zone, as YYYY-MM-DD. */
export function dayIn(iso: string | number | Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

/** The UTC instant a local midnight in tz falls on. */
export function midnightUtc(day: string, tz: string): string {
  const guess = Date.parse(`${day}T00:00:00Z`)
  // Offset of tz at that moment (positive east of UTC), corrected once for DST edges.
  const off = (at: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(at))
      .reduce<Record<string, string>>((a, x) => ((a[x.type] = x.value), a), {})
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at
  }
  let t = guess - off(guess)
  t = guess - off(t)
  return new Date(t).toISOString()
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

/** Read the page's filters; defaults to the last 30 days in the viewer's time zone. Ranges are capped at 366 days. */
export function parseSignupQuery(sp: URLSearchParams, now = Date.now()): SignupQuery {
  const tzRaw = (sp.get('tz') ?? '').trim()
  const tz = tzRaw && isTimeZone(tzRaw) ? tzRaw : 'UTC'
  const today = dayIn(now, tz)
  let to = DAY.test(sp.get('to') ?? '') ? (sp.get('to') as string) : today
  let from = DAY.test(sp.get('from') ?? '') ? (sp.get('from') as string) : addDays(to, -29)
  if (from > to) [from, to] = [to, from]
  if (Date.parse(to) - Date.parse(from) > 365 * 86_400_000) from = addDays(to, -365)
  const source = sp.get('source') === 'mixpanel' || sp.get('source') === 'database' ? (sp.get('source') as 'mixpanel' | 'database') : ''
  const page = Math.min(Math.max(Number.parseInt(sp.get('page') ?? '0', 10) || 0, 0), 1000)
  return { from, to, tz, source, q: (sp.get('q') ?? '').trim().slice(0, 100), page }
}

/** Count sign-ups per day across the range (every day present, zeros included). */
export function countByDay(times: string[], q: Pick<SignupQuery, 'from' | 'to' | 'tz'>): { day: string; count: number }[] {
  const counts = new Map<string, number>()
  for (let d = q.from; d <= q.to; d = addDays(d, 1)) counts.set(d, 0)
  for (const t of times) {
    const d = dayIn(t, q.tz)
    if (counts.has(d)) counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  return [...counts].map(([day, count]) => ({ day, count }))
}
