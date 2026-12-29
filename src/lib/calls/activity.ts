// CC6: call activity tiles and the call log — pure helpers.
import type { CallOutcome } from './core'

export const TILES = ['attempted', 'connected', 'unreachable', 'interested', 'connect_rate', 'talk_time', 'avg_call', 'not_logged', 'follow_ups_set', 'follow_ups_due'] as const
export type Tile = (typeof TILES)[number]
export const DEFAULT_TILES: Tile[] = ['attempted', 'connected', 'unreachable', 'interested', 'follow_ups_set', 'follow_ups_due']

/** Saved tile choice → a clean list (unknown keys dropped, no repeats). NULL/empty: defaults. */
export function cleanTiles(raw: unknown): Tile[] {
  if (!Array.isArray(raw)) return DEFAULT_TILES
  const out: Tile[] = []
  for (const k of raw) if ((TILES as readonly string[]).includes(k) && !out.includes(k as Tile)) out.push(k as Tile)
  return out.length ? out : DEFAULT_TILES
}

export interface ActivityCallRow {
  user_id: string | null
  outcome: string | null
  connected: boolean | null
  positive: boolean | null
  logged_at: string | null
  follow_up_at: string | null
  duration_seconds: number | null
}

export type TileValues = Record<Tile, number>
export interface AgentTiles {
  user_id: string | null
  values: TileValues
}

const empty = (): TileValues => Object.fromEntries(TILES.map((t) => [t, 0])) as TileValues

/**
 * Tile numbers per agent and for the whole team. Outcomes are read with the
 * current settings, so changing what counts as connected/unreachable
 * applies to past calls too; a call whose outcome is gone keeps what was
 * stored when it was logged.
 */
export function activityTiles(rows: ActivityCallRow[], outcomes: CallOutcome[], followUpsDue: Record<string, number>): { agents: AgentTiles[]; team: TileValues } {
  const byKey = new Map(outcomes.map((o) => [o.key, o]))
  const map = new Map<string | null, TileValues>()
  const durations = new Map<string | null, { sum: number; n: number }>()
  const at = (u: string | null) => {
    let v = map.get(u)
    if (!v) map.set(u, (v = empty()))
    return v
  }
  for (const r of rows) {
    const v = at(r.user_id)
    v.attempted++
    const o = r.outcome ? byKey.get(r.outcome) : undefined
    const connected = o ? o.connected : r.connected === true
    const unreachable = o ? o.unreachable : r.outcome !== null && r.connected === false
    const positive = o ? o.positive : r.positive === true
    if (connected) v.connected++
    if (unreachable) v.unreachable++
    if (positive) v.interested++
    if (!r.logged_at) v.not_logged++
    if (r.follow_up_at) v.follow_ups_set++
    if (r.duration_seconds && r.duration_seconds > 0) {
      v.talk_time += r.duration_seconds
      const d = durations.get(r.user_id) ?? { sum: 0, n: 0 }
      d.sum += r.duration_seconds
      d.n++
      durations.set(r.user_id, d)
    }
  }
  for (const [u, n] of Object.entries(followUpsDue)) at(u).follow_ups_due = n
  const team = empty()
  let teamDur = { sum: 0, n: 0 }
  for (const [u, v] of map) {
    v.connect_rate = v.attempted ? Math.round((v.connected / v.attempted) * 100) : 0
    const d = durations.get(u)
    v.avg_call = d && d.n ? Math.round(d.sum / d.n) : 0
    if (d) teamDur = { sum: teamDur.sum + d.sum, n: teamDur.n + d.n }
    for (const t of TILES) if (t !== 'connect_rate' && t !== 'avg_call') team[t] += v[t]
  }
  team.connect_rate = team.attempted ? Math.round((team.connected / team.attempted) * 100) : 0
  team.avg_call = teamDur.n ? Math.round(teamDur.sum / teamDur.n) : 0
  const agents = [...map.entries()].map(([user_id, values]) => ({ user_id, values })).sort((a, b) => b.values.attempted - a.values.attempted)
  return { agents, team }
}

/** Seconds → "1:05:09" / "4:07" / "0:42". */
export function formatSeconds(s: number): string {
  const sec = Math.max(0, Math.round(s))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const r = String(sec % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

export const LOG_PAGE = 50

export interface LogFilters {
  from: string | null
  to: string | null
  agent: string | null
  outcome: string | null
  direction: 'inbound' | 'outbound' | null
  recording: boolean
  unlogged: boolean
  /** QA: only calls nobody has scored yet. */
  unreviewed: boolean
  q: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Read the call log's filters from a query string; anything malformed is ignored. */
export function parseLogFilters(p: URLSearchParams): LogFilters {
  const day = (v: string | null) => (v && DAY.test(v) ? v : null)
  const agent = p.get('agent')
  const outcome = p.get('outcome')
  const direction = p.get('direction')
  return {
    from: day(p.get('from')),
    to: day(p.get('to')),
    agent: agent === 'me' || (agent && UUID.test(agent)) ? agent : null,
    outcome: outcome === 'none' || (outcome && /^[a-z0-9_]{1,40}$/.test(outcome)) ? outcome : null,
    direction: direction === 'inbound' || direction === 'outbound' ? direction : null,
    recording: p.get('recording') === '1',
    unlogged: p.get('unlogged') === '1',
    unreviewed: p.get('reviewed') === '0',
    q: (p.get('q') ?? '').replace(/[,()*%\\]/g, ' ').trim().slice(0, 60),
  }
}
