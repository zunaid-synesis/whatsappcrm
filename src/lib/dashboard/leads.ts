// CC14: the Leads dashboard — pure numbers from leads, stages and calls.

import { addDays, localDate, localParts, zonedToUtc } from '@/lib/calendar/tz'
import { compare, type Change, type OverviewRange } from './overview'

export const STALE_DAYS = 7

export interface LeadRow {
  id: string
  owner_id: string | null
  stage_id: string
  source: string
  deal_id: string | null
  follow_up_at: string | null
  stage_changed_at: string
  last_activity_at: string
  created_at: string
}

export interface StageRow {
  id: string
  name: string
  color: string
  position: number
  kind: 'open' | 'won' | 'lost'
}

export interface CallRow {
  user_id: string | null
  lead_id: string | null
  connected: boolean | null
  started_at: string
}

export interface LeadKpi {
  value: number | null
  previous: number | null
  change: Change
  spark: number[]
}

export interface LeadsOverview {
  days: OverviewRange
  unit: 'hour' | 'day'
  /** Bucket starts, ISO. */
  buckets: string[]
  kpis: {
    newLeads: LeadKpi
    won: LeadKpi
    /** Won ÷ leads decided (won + lost) in the period, 0–1. */
    winRate: LeadKpi
    calls: LeadKpi
  }
  open: number
  followUps: { overdue: number; today: number }
  attention: { unassigned: number; overdue: number; stale: number }
  series: { t: string; created: number; won: number }[]
  stages: { id: string; name: string; color: string; kind: StageRow['kind']; count: number }[]
  sources: { source: string; count: number }[]
  team: { user_id: string; owned: number; open: number; created: number; won: number; calls: number; connected: number; overdue: number }[]
}

interface Opts {
  days: OverviewRange
  tz: string
  now: number
}

/** Bucket boundaries for the current and previous period (hours for "today", else days). */
export function periodBuckets(days: OverviewRange, tz: string, now: number): { unit: 'hour' | 'day'; starts: number[]; end: number; prevStart: number } {
  const today = localDate(now, tz)
  if (days === 1) {
    const starts = Array.from({ length: 24 }, (_, h) => zonedToUtc(today, `${String(h).padStart(2, '0')}:00`, tz))
    return { unit: 'hour', starts, end: zonedToUtc(addDays(today, 1), '00:00', tz), prevStart: zonedToUtc(addDays(today, -1), '00:00', tz) }
  }
  const first = addDays(today, -(days - 1))
  const starts = Array.from({ length: days }, (_, i) => zonedToUtc(addDays(first, i), '00:00', tz))
  return { unit: 'day', starts, end: zonedToUtc(addDays(today, 1), '00:00', tz), prevStart: zonedToUtc(addDays(first, -days), '00:00', tz) }
}

function bucketIndex(ms: number, starts: number[], end: number): number {
  if (ms < starts[0] || ms >= end) return -1
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= ms) lo = mid
    else hi = mid - 1
  }
  return lo
}

const kpi = (value: number | null, previous: number | null, spark: number[], lowerIsBetter = false): LeadKpi => ({
  value,
  previous,
  change: compare(value, previous, lowerIsBetter),
  spark,
})

export function leadsOverview(leads: LeadRow[], stages: StageRow[], calls: CallRow[], opts: Opts): LeadsOverview {
  const { days, tz, now } = opts
  const { unit, starts, end, prevStart } = periodBuckets(days, tz, now)
  const start = starts[0]
  const n = starts.length
  const kind = new Map(stages.map((s) => [s.id, s.kind]))
  const isWon = (l: LeadRow) => kind.get(l.stage_id) === 'won' || l.deal_id !== null
  const isLost = (l: LeadRow) => !isWon(l) && kind.get(l.stage_id) === 'lost'
  const isOpen = (l: LeadRow) => !isWon(l) && !isLost(l)
  const t = (iso: string | null) => (iso ? Date.parse(iso) : NaN)
  const inPrev = (ms: number) => ms >= prevStart && ms < start
  const todayEnd = zonedToUtc(addDays(localDate(now, tz), 1), '00:00', tz)
  const staleBefore = now - STALE_DAYS * 86_400_000

  const created = new Array(n).fill(0)
  const won = new Array(n).fill(0)
  const lost = new Array(n).fill(0)
  let prevCreated = 0
  let prevWon = 0
  let prevLost = 0
  const stageCount = new Map<string, number>()
  const sourceCount = new Map<string, number>()
  type Team = LeadsOverview['team'][number]
  const team = new Map<string, Team>()
  const member = (id: string): Team => {
    let m = team.get(id)
    if (!m) team.set(id, (m = { user_id: id, owned: 0, open: 0, created: 0, won: 0, calls: 0, connected: 0, overdue: 0 }))
    return m
  }
  let open = 0
  const followUps = { overdue: 0, today: 0 }
  const attention = { unassigned: 0, overdue: 0, stale: 0 }

  for (const l of leads) {
    const c = t(l.created_at)
    const ci = bucketIndex(c, starts, end)
    if (ci >= 0) {
      created[ci]++
      sourceCount.set(l.source, (sourceCount.get(l.source) ?? 0) + 1)
    } else if (inPrev(c)) prevCreated++
    const decided = t(l.stage_changed_at)
    const di = bucketIndex(decided, starts, end)
    if (isWon(l)) {
      if (di >= 0) won[di]++
      else if (inPrev(decided)) prevWon++
    } else if (isLost(l)) {
      if (di >= 0) lost[di]++
      else if (inPrev(decided)) prevLost++
    }
    stageCount.set(l.stage_id, (stageCount.get(l.stage_id) ?? 0) + 1)
    const f = t(l.follow_up_at)
    const overdue = isOpen(l) && f < now
    if (isOpen(l)) {
      open++
      if (overdue) followUps.overdue++
      else if (f < todayEnd) followUps.today++
      if (!l.owner_id) attention.unassigned++
      if (overdue) attention.overdue++
      if (t(l.last_activity_at) < staleBefore) attention.stale++
    }
    if (l.owner_id) {
      const m = member(l.owner_id)
      m.owned++
      if (isOpen(l)) m.open++
      if (ci >= 0) m.created++
      if (isWon(l) && di >= 0) m.won++
      if (overdue) m.overdue++
    }
  }

  const callsBy = new Array(n).fill(0)
  let prevCalls = 0
  for (const c of calls) {
    const s = t(c.started_at)
    const i = bucketIndex(s, starts, end)
    if (i >= 0) {
      callsBy[i]++
      if (c.user_id) {
        const m = member(c.user_id)
        m.calls++
        if (c.connected) m.connected++
      }
    } else if (inPrev(s)) prevCalls++
  }

  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const wonNow = sum(won)
  const decidedNow = wonNow + sum(lost)
  const rate = (w: number, d: number) => (d ? w / d : null)
  const winSpark = won.map((w, i) => (w + lost[i] ? w / (w + lost[i]) : 0))

  return {
    days,
    unit,
    buckets: starts.map((s) => new Date(s).toISOString()),
    kpis: {
      newLeads: kpi(sum(created), prevCreated, created),
      won: kpi(wonNow, prevWon, won),
      winRate: kpi(rate(wonNow, decidedNow), rate(prevWon, prevWon + prevLost), winSpark),
      calls: kpi(sum(callsBy), prevCalls, callsBy),
    },
    open,
    followUps,
    attention,
    series: starts.map((s, i) => ({ t: new Date(s).toISOString(), created: created[i], won: won[i] })),
    stages: [...stages].sort((a, b) => a.position - b.position).map((s) => ({ id: s.id, name: s.name, color: s.color, kind: s.kind, count: stageCount.get(s.id) ?? 0 })),
    sources: [...sourceCount.entries()].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count),
    team: [...team.values()].sort((a, b) => b.won - a.won || b.calls - a.calls || b.open - a.open),
  }
}

/** For hour buckets: the local hour of a bucket start. */
export function bucketHour(iso: string, tz: string): number {
  return localParts(Date.parse(iso), tz).hour
}
