/** CC13 leaderboard on the server: who won what, who called whom, in a period. */

import type { SupabaseClient } from '@supabase/supabase-js'
import { eligibleAgents } from '@/lib/distribution/server'
import { loadStages } from '@/lib/leads/server'
import { buildBoard, periodRange, type CallFact, type DecidedLead, type Incentive, type Metric, type Period, type Row, type Target } from './core'

const CAP = 20_000

async function all<T>(run: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < CAP; from += 1000) {
    const { data, error } = await run(from, from + 999)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return out
}

export interface Board {
  period: Period
  metric: Metric
  from: string
  to: string
  currency: string
  rows: Row[]
  targets: Target[]
  incentives: Incentive[]
}

export async function loadBoard(db: SupabaseClient, accountId: string, period: Period, metric: Metric, tz: string, now = Date.now()): Promise<Board> {
  const { start, end, from, to } = periodRange(period, tz, now)
  const startIso = new Date(start).toISOString()
  const endIso = new Date(end).toISOString()
  const [agents, stages, account, targets, incentives] = await Promise.all([
    eligibleAgents(db, accountId),
    loadStages(db, accountId),
    db.from('accounts').select('default_currency').eq('id', accountId).maybeSingle(),
    db.from('leaderboard_targets').select('id, metric, period, user_id, target').eq('account_id', accountId),
    db.from('leaderboard_incentives').select('id, title, description, metric, period, active, position').eq('account_id', accountId).eq('active', true).order('position').order('created_at'),
  ])
  const kind = new Map(stages.map((s) => [s.id, s.kind]))
  const currency = (account.data?.default_currency as string | undefined) ?? 'USD'

  // Leads decided (moved to won or lost, or turned into a deal) in the period, by their owner.
  const leadRows = await all<{ owner_id: string; stage_id: string; deal_id: string | null; value: number | string | null; currency: string | null }>((a, b) =>
    db.from('leads').select('owner_id, stage_id, deal_id, value, currency').eq('account_id', accountId).not('owner_id', 'is', null).gte('stage_changed_at', startIso).lt('stage_changed_at', endIso).range(a, b),
  )
  const leads: DecidedLead[] = []
  for (const l of leadRows) {
    const won = kind.get(l.stage_id) === 'won' || l.deal_id !== null
    if (!won && kind.get(l.stage_id) !== 'lost') continue
    leads.push({ owner_id: l.owner_id, won, value: l.value === null ? null : Number(l.value), currency: l.currency })
  }
  const calls = await all<CallFact>((a, b) =>
    db.from('calls').select('user_id, connected').eq('account_id', accountId).not('user_id', 'is', null).gte('started_at', startIso).lt('started_at', endIso).range(a, b),
  )
  return {
    period,
    metric,
    from,
    to,
    currency,
    rows: buildBoard(agents, leads, calls, currency, metric),
    targets: ((targets.data ?? []) as Target[]).map((t) => ({ ...t, target: Number(t.target) })),
    incentives: (incentives.data ?? []) as Incentive[],
  }
}
