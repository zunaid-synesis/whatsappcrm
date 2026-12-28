// CC3: reasons for stage changes — pure helpers.

export interface StageReason {
  id: string
  stage_id: string | null
  label: string
  enabled: boolean
  position: number
}

export const REASON_COLUMNS = 'id, stage_id, label, enabled, position'
export const MAX_REASONS = 100

/** Reasons offered for a move into `stageId`: that stage's own, then the shared list. */
export function reasonsForStage(reasons: StageReason[], stageId: string): StageReason[] {
  const on = reasons.filter((r) => r.enabled)
  const by = (a: StageReason, b: StageReason) => a.position - b.position || a.label.localeCompare(b.label)
  return [...on.filter((r) => r.stage_id === stageId).sort(by), ...on.filter((r) => r.stage_id === null).sort(by)]
}

export interface ChosenReason {
  reasonId: string | null
  reason: string | null
  note: string | null
}

/**
 * The reason sent with a stage move. Required only when the setting is on
 * and the stage has reasons to pick from (otherwise nobody could move it).
 */
export function resolveReason(
  reasons: StageReason[],
  stageId: string,
  input: { reason_id?: unknown; reason_note?: unknown } | null | undefined,
  required: boolean,
): ChosenReason | { error: string; code: 'reason_required' | 'reason_invalid' } {
  const offered = reasonsForStage(reasons, stageId)
  const note = typeof input?.reason_note === 'string' ? input.reason_note.trim().slice(0, 500) || null : null
  const rawId = input?.reason_id
  if (rawId === undefined || rawId === null || rawId === '') {
    if (required && offered.length) return { error: 'Pick a reason for this stage change.', code: 'reason_required' }
    return { reasonId: null, reason: null, note }
  }
  const found = typeof rawId === 'string' ? offered.find((r) => r.id === rawId) : undefined
  if (!found) return { error: 'That reason is not available for this stage.', code: 'reason_invalid' }
  return { reasonId: found.id, reason: found.label, note }
}

export interface ReasonInput {
  stage_id: string | null
  label: string
  enabled: boolean
}

/** Validate a reason create/update. `stageIds` = this workspace's stages. */
export function cleanReasonInput(body: Record<string, unknown> | null, stageIds: Set<string>, partial = false): { reason: Partial<ReasonInput> } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const out: Partial<ReasonInput> = {}
  if (!partial || 'label' in body) {
    const label = typeof body.label === 'string' ? body.label.replace(/\s+/g, ' ').trim() : ''
    if (!label) return { error: 'Enter the reason.' }
    if (label.length > 120) return { error: 'Keep the reason under 120 characters.' }
    out.label = label
  }
  if (!partial || 'stage_id' in body) {
    const s = body.stage_id
    if (s === null || s === undefined || s === '') out.stage_id = null
    else if (typeof s === 'string' && stageIds.has(s)) out.stage_id = s
    else return { error: 'Unknown stage.' }
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return { error: 'enabled must be true or false.' }
    out.enabled = body.enabled
  } else if (!partial) out.enabled = true
  return { reason: out }
}
