/**
 * CC9 lead distribution: pure rules for splitting a batch of leads among
 * agents, scoring agents for the AI suggestion, and checking what the AI
 * returns. The AI only ever suggests; a person confirms before anything
 * is assigned.
 */

export type Mode = 'manual' | 'even' | 'balance' | 'ai'
export const MODES: Mode[] = ['manual', 'even', 'balance', 'ai']

/** Most leads shared out in one go. */
export const MAX_BATCH = 2000
export const MAX_AGENTS = 50

export interface BatchLead {
  id: string
  source: string
  owner_id: string | null
}

export interface AgentStats {
  user_id: string
  name: string
  /** Open-stage leads they own now. */
  open_leads: number
  /** Open follow-up tasks due now or earlier. */
  follow_ups_due: number
  /** Leads they owned that reached a won / lost stage in the last 90 days. */
  won_90d: number
  lost_90d: number
  /** Won leads by source in the last 90 days. */
  won_by_source: Record<string, number>
  closed_by_source: Record<string, number>
}

export interface Assignment {
  lead_id: string
  owner_id: string | null
}

/** Equal counts (differ by at most one), earlier agents first. */
export function evenCounts(total: number, agents: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  const base = Math.floor(total / agents.length)
  agents.forEach((a, i) => (out[a] = base + (i < total % agents.length ? 1 : 0)))
  return out
}

/**
 * Even out workload: give leads to whoever has the fewest open leads,
 * one at a time, so everyone ends as level as possible.
 */
export function balanceCounts(total: number, agents: string[], openLeads: Record<string, number>): Record<string, number> {
  const load = new Map(agents.map((a) => [a, openLeads[a] ?? 0]))
  const out: Record<string, number> = Object.fromEntries(agents.map((a) => [a, 0]))
  for (let i = 0; i < total; i++) {
    let best = agents[0]
    for (const a of agents) if ((load.get(a) ?? 0) < (load.get(best) ?? 0)) best = a
    out[best] += 1
    load.set(best, (load.get(best) ?? 0) + 1)
  }
  return out
}

/** Make counts add up to `total`: trims or tops up, keeping the shape. */
export function fixCounts(counts: Record<string, number>, total: number, agents: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const a of agents) out[a] = Math.max(0, Math.floor(Number(counts[a]) || 0))
  let sum = agents.reduce((s, a) => s + out[a], 0)
  if (sum === 0) return evenCounts(total, agents)
  // Scale, then hand out the remainder one by one to the biggest shares.
  if (sum !== total) {
    const scaled = agents.map((a) => ({ a, exact: (out[a] / sum) * total }))
    for (const s of scaled) out[s.a] = Math.floor(s.exact)
    sum = agents.reduce((x, a) => x + out[a], 0)
    scaled.sort((x, y) => y.exact - Math.floor(y.exact) - (x.exact - Math.floor(x.exact)))
    for (let i = 0; sum < total; i = (i + 1) % scaled.length, sum++) out[scaled[i].a] += 1
  }
  return out
}

/**
 * Turn counts into assignments. Leads whose source an agent is preferred
 * for go to them first; the rest fill in order. Leads already owned by
 * the person they'd go to stay put and count toward that person.
 */
export function assign(leads: BatchLead[], counts: Record<string, number>, prefer: Record<string, string[]> = {}): Assignment[] {
  const left = { ...counts }
  const out = new Map<string, string | null>()
  const free: BatchLead[] = []
  for (const l of leads) {
    if (l.owner_id && (left[l.owner_id] ?? 0) > 0) {
      out.set(l.id, l.owner_id)
      left[l.owner_id] -= 1
    } else free.push(l)
  }
  const pending: BatchLead[] = []
  for (const l of free) {
    const fan = Object.keys(left).find((a) => left[a] > 0 && (prefer[a] ?? []).includes(l.source))
    if (fan) {
      out.set(l.id, fan)
      left[fan] -= 1
    } else pending.push(l)
  }
  const order = Object.keys(left)
  let i = 0
  for (const l of pending) {
    let tries = 0
    while (tries < order.length && left[order[i % order.length]] <= 0) {
      i++
      tries++
    }
    if (tries >= order.length) break
    const a = order[i % order.length]
    out.set(l.id, a)
    left[a] -= 1
    i++
  }
  return leads.filter((l) => out.has(l.id)).map((l) => ({ lead_id: l.id, owner_id: out.get(l.id) ?? null }))
}

export function rate(won: number, closed: number): number | null {
  return closed >= 3 ? Math.round((won / closed) * 100) : null
}

/**
 * A plain score per agent (higher = should get more): free capacity,
 * minus follow-ups already waiting, plus recent results. Shown next to
 * the AI suggestion and given to the AI as the facts to reason from.
 */
export function agentScore(a: AgentStats, teamOpenAvg: number): number {
  const capacity = Math.max(-50, Math.min(50, (teamOpenAvg - a.open_leads) * 2))
  const backlog = Math.min(30, a.follow_ups_due * 2)
  const r = rate(a.won_90d, a.won_90d + a.lost_90d)
  const results = r === null ? 0 : (r - 30) / 2
  return Math.round(50 + capacity - backlog + results)
}

/** Counts from scores: everyone with a positive score gets a share. */
export function scoreCounts(total: number, stats: AgentStats[]): Record<string, number> {
  const avg = stats.reduce((s, a) => s + a.open_leads, 0) / Math.max(1, stats.length)
  const weights = Object.fromEntries(stats.map((a) => [a.user_id, Math.max(1, agentScore(a, avg))]))
  return fixCounts(weights, total, stats.map((a) => a.user_id))
}

export interface Suggestion {
  counts: Record<string, number>
  prefer: Record<string, string[]>
  reasons: Record<string, string>
  summary: string
}

/** Prompt for the AI suggestion. Facts only: no names of leads, no contact details. */
export function buildPrompt(stats: AgentStats[], batch: { total: number; by_source: Record<string, number> }, language: string): { system: string; user: string } {
  const avg = stats.reduce((s, a) => s + a.open_leads, 0) / Math.max(1, stats.length)
  const agents = stats.map((a) => ({
    id: a.user_id,
    name: a.name,
    open_leads: a.open_leads,
    follow_ups_due: a.follow_ups_due,
    won_90d: a.won_90d,
    lost_90d: a.lost_90d,
    win_rate_percent: rate(a.won_90d, a.won_90d + a.lost_90d),
    win_rate_by_source_percent: Object.fromEntries(Object.keys(batch.by_source).map((s) => [s, rate(a.won_by_source[s] ?? 0, a.closed_by_source[s] ?? 0)])),
    score: agentScore(a, avg),
  }))
  const system = [
    'You help a sales team lead share out new leads among agents fairly and well.',
    'Balance three things: free capacity (fewer open leads and follow-ups due means more room), recent results (higher win rate can take more), and source fit (an agent who wins more of a source can be preferred for it).',
    'Nobody should be starved or flooded without a clear reason. Agents with little history (win rate null) get a normal share.',
    `Write reasons in ${language}, short and plain, one sentence each, citing the numbers.`,
    'Reply with JSON only, no other text, in this shape:',
    '{"summary": "...", "agents": [{"id": "<agent id>", "count": <whole number>, "prefer_sources": ["facebook"], "reason": "..."}]}',
    `The counts must add up to exactly ${batch.total}. Use only the agent ids given.`,
  ].join('\n')
  const user = JSON.stringify({ leads_to_share: batch.total, leads_by_source: batch.by_source, agents })
  return { system, user }
}

/** Read the AI's reply; anything off is fixed or dropped, never trusted blindly. */
export function parseSuggestion(text: string, agentIds: string[], total: number, sources: string[]): Suggestion | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let raw: unknown
  try {
    raw = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const r = raw as { summary?: unknown; agents?: unknown }
  if (!Array.isArray(r.agents)) return null
  const counts: Record<string, number> = {}
  const prefer: Record<string, string[]> = {}
  const reasons: Record<string, string> = {}
  for (const a of r.agents) {
    const x = (a ?? {}) as { id?: unknown; count?: unknown; prefer_sources?: unknown; reason?: unknown }
    if (typeof x.id !== 'string' || !agentIds.includes(x.id)) continue
    counts[x.id] = Math.max(0, Math.floor(Number(x.count) || 0))
    prefer[x.id] = Array.isArray(x.prefer_sources) ? x.prefer_sources.filter((s): s is string => typeof s === 'string' && sources.includes(s)) : []
    if (typeof x.reason === 'string') reasons[x.id] = x.reason.trim().slice(0, 300)
  }
  if (!Object.keys(counts).length) return null
  return {
    counts: fixCounts(counts, total, agentIds),
    prefer,
    reasons,
    summary: typeof r.summary === 'string' ? r.summary.trim().slice(0, 600) : '',
  }
}

/** Assignments sent back to be applied: checked against the batch. */
export function cleanAssignments(raw: unknown, allowedOwners: Set<string>): Assignment[] | { error: string } {
  if (!Array.isArray(raw) || !raw.length) return { error: 'Nothing to assign.' }
  if (raw.length > MAX_BATCH) return { error: `At most ${MAX_BATCH} leads at a time.` }
  const UUID = /^[0-9a-f-]{36}$/i
  const seen = new Set<string>()
  const out: Assignment[] = []
  for (const r of raw) {
    const x = (r ?? {}) as { lead_id?: unknown; owner_id?: unknown }
    if (typeof x.lead_id !== 'string' || !UUID.test(x.lead_id) || seen.has(x.lead_id)) return { error: 'Invalid assignment.' }
    const owner = x.owner_id === null ? null : typeof x.owner_id === 'string' && allowedOwners.has(x.owner_id) ? x.owner_id : undefined
    if (owner === undefined) return { error: 'Leads can only go to active team members.' }
    seen.add(x.lead_id)
    out.push({ lead_id: x.lead_id, owner_id: owner })
  }
  return out
}
