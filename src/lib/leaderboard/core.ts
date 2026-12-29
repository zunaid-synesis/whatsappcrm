/** CC13 leaderboard: pure rules (periods, ranking, targets, input checks). */

import { addDays, localDate, zonedToUtc } from '@/lib/calendar/tz'

export const PERIODS = ['day', 'week', 'month'] as const
export type Period = (typeof PERIODS)[number]
export const METRICS = ['won', 'value', 'calls', 'connected', 'win_rate'] as const
export type Metric = (typeof METRICS)[number]
export const TARGET_METRICS = ['won', 'value', 'calls', 'connected'] as const
export type TargetMetric = (typeof TARGET_METRICS)[number]

export const isPeriod = (v: unknown): v is Period => typeof v === 'string' && (PERIODS as readonly string[]).includes(v)
export const isMetric = (v: unknown): v is Metric => typeof v === 'string' && (METRICS as readonly string[]).includes(v)
export const isTargetMetric = (v: unknown): v is TargetMetric => typeof v === 'string' && (TARGET_METRICS as readonly string[]).includes(v)

/** Start and end (ms) of today / this week (Monday first) / this month in a time zone. */
export function periodRange(period: Period, tz: string, now: number): { start: number; end: number; from: string; to: string } {
  const today = localDate(now, tz)
  let from = today
  let to = addDays(today, 1)
  if (period === 'week') {
    const dow = new Date(`${today}T12:00:00Z`).getUTCDay() // 0 = Sunday
    from = addDays(today, -((dow + 6) % 7))
    to = addDays(from, 7)
  } else if (period === 'month') {
    from = `${today.slice(0, 7)}-01`
    const [y, m] = today.split('-').map(Number)
    to = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  }
  return { start: zonedToUtc(from, '00:00', tz), end: zonedToUtc(to, '00:00', tz), from, to: addDays(to, -1) }
}

export interface DecidedLead {
  owner_id: string
  won: boolean
  value: number | null
  currency: string | null
}
export interface CallFact {
  user_id: string
  connected: boolean | null
}

export interface Row {
  user_id: string
  name: string
  won: number
  lost: number
  value: number
  /** Won leads in another currency (not in value). */
  other_currency: number
  calls: number
  connected: number
  win_rate: number | null
  rank: number
}

export const metricValue = (r: Row, m: Metric): number => (m === 'win_rate' ? r.win_rate ?? -1 : r[m])

/** One row per agent, ranked on the chosen metric (ties share a rank; then by won, then calls, then name). */
export function buildBoard(agents: Map<string, string>, leads: DecidedLead[], calls: CallFact[], currency: string, metric: Metric): Row[] {
  const rows = new Map<string, Row>()
  for (const [id, name] of agents) rows.set(id, { user_id: id, name, won: 0, lost: 0, value: 0, other_currency: 0, calls: 0, connected: 0, win_rate: null, rank: 0 })
  for (const l of leads) {
    const r = rows.get(l.owner_id)
    if (!r) continue
    if (!l.won) {
      r.lost += 1
      continue
    }
    r.won += 1
    if (l.value && l.value > 0) {
      if (!l.currency || l.currency === currency) r.value += l.value
      else r.other_currency += 1
    }
  }
  for (const c of calls) {
    const r = rows.get(c.user_id)
    if (!r) continue
    r.calls += 1
    if (c.connected) r.connected += 1
  }
  const list = [...rows.values()]
  for (const r of list) {
    r.value = Math.round(r.value * 100) / 100
    r.win_rate = r.won + r.lost ? r.won / (r.won + r.lost) : null
  }
  list.sort((a, b) => metricValue(b, metric) - metricValue(a, metric) || b.won - a.won || b.calls - a.calls || a.name.localeCompare(b.name))
  let prev: number | null = null
  list.forEach((r, i) => {
    const v = metricValue(r, metric)
    r.rank = prev !== null && v === prev ? list[i - 1].rank : i + 1
    prev = v
  })
  return list
}

export interface Target {
  id: string
  metric: TargetMetric
  period: Period
  user_id: string | null
  target: number
}

/** The target that applies to a person: their own, else the one for everyone. */
export function targetFor(targets: Target[], metric: TargetMetric, period: Period, userId: string): number | null {
  const own = targets.find((t) => t.metric === metric && t.period === period && t.user_id === userId)
  if (own) return Number(own.target)
  const all = targets.find((t) => t.metric === metric && t.period === period && t.user_id === null)
  return all ? Number(all.target) : null
}

export function cleanTarget(body: Record<string, unknown> | null): { metric: TargetMetric; period: Period; user_id: string | null; target: number } | { error: string } {
  if (!isTargetMetric(body?.metric)) return { error: 'Pick what the target is for.' }
  if (!isPeriod(body?.period)) return { error: 'Pick a period.' }
  const user = body?.user_id
  if (user !== null && user !== undefined && (typeof user !== 'string' || !/^[0-9a-f-]{36}$/i.test(user))) return { error: 'Invalid person.' }
  const target = Number(body?.target)
  if (!Number.isFinite(target) || target <= 0 || target > 1e12) return { error: 'Enter a target above 0.' }
  const whole = body?.metric !== 'value'
  if (whole && !Number.isInteger(target)) return { error: 'Use a whole number.' }
  return { metric: body!.metric as TargetMetric, period: body!.period as Period, user_id: (user as string | null | undefined) ?? null, target: Math.round(target * 100) / 100 }
}

export interface Incentive {
  id: string
  title: string
  description: string | null
  metric: Metric | null
  period: Period | null
  active: boolean
  position: number
}

export function cleanIncentive(body: Record<string, unknown> | null): Omit<Incentive, 'id' | 'position'> | { error: string } {
  const title = typeof body?.title === 'string' ? body.title.trim() : ''
  if (!title || title.length > 120) return { error: 'Give the incentive a title (up to 120 characters).' }
  const description = typeof body?.description === 'string' ? body.description.trim().slice(0, 1000) || null : null
  const metric = body?.metric === null || body?.metric === undefined || body?.metric === '' ? null : body.metric
  const period = body?.period === null || body?.period === undefined || body?.period === '' ? null : body.period
  if (metric !== null && !isMetric(metric)) return { error: 'Invalid metric.' }
  if (period !== null && !isPeriod(period)) return { error: 'Invalid period.' }
  return { title, description, metric, period, active: body?.active !== false }
}
