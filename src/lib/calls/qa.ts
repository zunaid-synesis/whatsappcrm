// CC7: call QA scorecards — pure helpers.

export interface QaCriterion {
  id: string
  label: string
  description: string | null
  max_points: number
  enabled: boolean
  position: number
}
export const CRITERION_COLUMNS = 'id, label, description, max_points, enabled, position'
export const MAX_CRITERIA = 30

export interface ReviewScore {
  label: string
  score: number
  max: number
}
export interface CallReview {
  id: string
  call_id: string
  agent_id: string | null
  reviewer_id: string | null
  scores: Record<string, ReviewScore>
  total: number
  max_total: number
  comment: string | null
  created_at: string
  updated_at: string
}
export const REVIEW_COLUMNS = 'id, call_id, agent_id, reviewer_id, scores, total, max_total, comment, created_at, updated_at'

export function cleanCriterionInput(body: Record<string, unknown> | null, partial = false): { criterion: Partial<QaCriterion> } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const out: Partial<QaCriterion> = {}
  if (!partial || 'label' in body) {
    const l = typeof body.label === 'string' ? body.label.replace(/\s+/g, ' ').trim() : ''
    if (!l || l.length > 120) return { error: 'Name: 1–120 characters.' }
    out.label = l
  }
  if ('description' in body) {
    const d = typeof body.description === 'string' ? body.description.trim() : ''
    if (d.length > 500) return { error: 'Description: up to 500 characters.' }
    out.description = d || null
  }
  if (!partial || 'max_points' in body) {
    const m = body.max_points === undefined ? 5 : Number(body.max_points)
    if (!Number.isInteger(m) || m < 1 || m > 10) return { error: 'Points: 1–10.' }
    out.max_points = m
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return { error: 'enabled must be true or false.' }
    out.enabled = body.enabled
  }
  if ('position' in body) {
    const p = Number(body.position)
    if (!Number.isInteger(p) || p < 0 || p > 1000) return { error: 'Invalid position.' }
    out.position = p
  }
  return { criterion: out }
}

/**
 * Turn submitted scores into a stored review. Every enabled criterion must
 * be scored (0..max); scores for unknown or disabled criteria are dropped.
 */
export function buildReview(
  criteria: QaCriterion[],
  raw: unknown,
  comment: unknown,
): { scores: Record<string, ReviewScore>; total: number; max_total: number; comment: string | null } | { error: string } {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const active = criteria.filter((c) => c.enabled)
  if (!active.length) return { error: 'Set up the scorecard in Settings → Calling first.' }
  const scores: Record<string, ReviewScore> = {}
  let total = 0
  let max = 0
  for (const c of active) {
    const v = Number(given[c.id])
    if (given[c.id] === undefined || given[c.id] === null || given[c.id] === '' || !Number.isInteger(v) || v < 0 || v > c.max_points) {
      return { error: `Score "${c.label}" from 0 to ${c.max_points}.` }
    }
    scores[c.id] = { label: c.label, score: v, max: c.max_points }
    total += v
    max += c.max_points
  }
  const text = typeof comment === 'string' ? comment.trim() : ''
  if (text.length > 4000) return { error: 'Keep the comment under 4,000 characters.' }
  return { scores, total, max_total: max, comment: text || null }
}

export const percent = (r: Pick<CallReview, 'total' | 'max_total'>) => (r.max_total ? Math.round((r.total / r.max_total) * 100) : 0)
