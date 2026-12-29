/**
 * Calling workflow (Sprint 12): pure rules for call outcomes, follow-up
 * shortcuts and call stats. Shared by the browser and the server.
 */

export interface CallOutcome {
  /** Stable key stored on calls (letters, digits, _). */
  key: string
  label: string
  /** The person answered (counts as "connected"). */
  connected: boolean
  /** A good result (counts as "interested"). */
  positive: boolean
  /** Couldn't reach the person (counts as "unreachable", CC6). */
  unreachable: boolean
}

export const MAX_OUTCOMES = 12

/** Default buttons; labels are message keys under Calls.defaultOutcomes. */
export const DEFAULT_OUTCOME_KEYS: Omit<CallOutcome, 'label'>[] = [
  { key: 'no_answer', connected: false, positive: false, unreachable: true },
  { key: 'busy', connected: false, positive: false, unreachable: true },
  { key: 'interested', connected: true, positive: true, unreachable: false },
  { key: 'call_back', connected: true, positive: false, unreachable: false },
  { key: 'not_interested', connected: true, positive: false, unreachable: false },
  { key: 'wrong_number', connected: false, positive: false, unreachable: true },
]

const KEY = /^[a-z0-9_]{1,40}$/

/** Key for a new custom outcome from its label (unique among `taken`). */
export function outcomeKey(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30) || 'outcome'
  let key = base
  for (let i = 2; taken.has(key); i++) key = `${base}_${i}`
  return key
}

/** Validate a saved list of outcome buttons. */
export function cleanOutcomes(raw: unknown): { outcomes: CallOutcome[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'Add at least one outcome.' }
  if (raw.length > MAX_OUTCOMES) return { error: `At most ${MAX_OUTCOMES} outcomes.` }
  const out: CallOutcome[] = []
  const keys = new Set<string>()
  const labels = new Set<string>()
  for (const item of raw) {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const label = typeof r.label === 'string' ? r.label.replace(/\s+/g, ' ').trim().slice(0, 60) : ''
    if (!label) return { error: 'Every outcome needs a name.' }
    if (labels.has(label.toLowerCase())) return { error: `"${label}" is listed twice.` }
    labels.add(label.toLowerCase())
    let key = typeof r.key === 'string' && KEY.test(r.key) && !keys.has(r.key) ? r.key : ''
    if (!key) key = outcomeKey(label, keys)
    keys.add(key)
    const connected = r.connected === true
    // Saved before CC6 (no "unreachable"): every not-connected outcome counts.
    const unreachable = typeof r.unreachable === 'boolean' ? r.unreachable && !connected : !connected
    out.push({ key, label, connected, positive: r.positive === true, unreachable })
  }
  return { outcomes: out }
}

/** Read stored outcomes; anything unusable falls back to the defaults. */
export function storedOutcomes(raw: unknown, defaultLabels: Record<string, string>): CallOutcome[] {
  const clean = raw == null ? null : cleanOutcomes(raw)
  if (clean && 'outcomes' in clean) return clean.outcomes
  return DEFAULT_OUTCOME_KEYS.map((o) => ({ ...o, label: defaultLabels[o.key] ?? o.key }))
}

/** Follow-up shortcuts, in the browser's local time. */
export function followUpPreset(preset: '1h' | 'tomorrow' | '3d' | 'week', now: Date): Date {
  const d = new Date(now)
  if (preset === '1h') {
    d.setMinutes(d.getMinutes() + 60, 0, 0)
    return d
  }
  const days = preset === 'tomorrow' ? 1 : preset === '3d' ? 3 : 7
  d.setDate(d.getDate() + days)
  d.setHours(10, 0, 0, 0)
  return d
}

export interface CallStatRow {
  user_id: string | null
  connected: boolean | null
  positive: boolean | null
  logged_at: string | null
}

export interface AgentStats {
  user_id: string
  calls: number
  connected: number
  positive: number
  unlogged: number
}

/** Calls, connected and interested per agent, busiest first. */
export function callStats(rows: CallStatRow[]): AgentStats[] {
  const by = new Map<string, AgentStats>()
  for (const r of rows) {
    if (!r.user_id) continue
    const s = by.get(r.user_id) ?? { user_id: r.user_id, calls: 0, connected: 0, positive: 0, unlogged: 0 }
    s.calls++
    if (r.connected) s.connected++
    if (r.positive) s.positive++
    if (!r.logged_at) s.unlogged++
    by.set(r.user_id, s)
  }
  return [...by.values()].sort((a, b) => b.calls - a.calls || b.positive - a.positive)
}

/** One line for the contact's notes and the lead's history. */
export function callSummary(outcomeLabel: string | null, note: string | null): string {
  const head = outcomeLabel ? `📞 ${outcomeLabel}` : '📞 Called'
  const n = note?.trim()
  return n ? `${head}: ${n}` : head
}
