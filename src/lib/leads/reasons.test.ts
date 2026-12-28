import { describe, expect, it } from 'vitest'
import { cleanReasonInput, reasonsForStage, resolveReason, type StageReason } from './reasons'

const r = (id: string, stage_id: string | null, label: string, position = 0, enabled = true): StageReason => ({ id, stage_id, label, position, enabled })
const reasons = [r('shared', null, 'Other'), r('lost1', 'lost', 'Price', 1), r('lost0', 'lost', 'Competitor', 0), r('off', 'lost', 'Old', 2, false)]

describe('reasonsForStage', () => {
  it("the stage's own reasons first, then the shared list; switched-off ones left out", () => {
    expect(reasonsForStage(reasons, 'lost').map((x) => x.id)).toEqual(['lost0', 'lost1', 'shared'])
    expect(reasonsForStage(reasons, 'won').map((x) => x.id)).toEqual(['shared'])
  })
})

describe('resolveReason', () => {
  it('saves the label as it is now, with a note', () => {
    expect(resolveReason(reasons, 'lost', { reason_id: 'lost1', reason_note: '  too pricey ' }, true)).toEqual({ reasonId: 'lost1', reason: 'Price', note: 'too pricey' })
  })
  it('requires one only when the setting is on and the stage has reasons', () => {
    expect(resolveReason(reasons, 'lost', {}, true)).toMatchObject({ code: 'reason_required' })
    expect(resolveReason(reasons, 'lost', {}, false)).toEqual({ reasonId: null, reason: null, note: null })
    expect(resolveReason([], 'lost', {}, true)).toEqual({ reasonId: null, reason: null, note: null })
    expect(resolveReason(reasons, 'lost', { reason_note: 'just a note' }, false)).toEqual({ reasonId: null, reason: null, note: 'just a note' })
  })
  it("rejects a reason that isn't offered for that stage, or is off", () => {
    expect(resolveReason(reasons, 'won', { reason_id: 'lost1' }, false)).toMatchObject({ code: 'reason_invalid' })
    expect(resolveReason(reasons, 'lost', { reason_id: 'off' }, false)).toMatchObject({ code: 'reason_invalid' })
    expect(resolveReason(reasons, 'lost', { reason_id: 5 }, false)).toMatchObject({ code: 'reason_invalid' })
  })
})

describe('cleanReasonInput', () => {
  const stages = new Set(['lost'])
  it('accepts a reason for every stage or one stage', () => {
    expect(cleanReasonInput({ label: '  Price   too high ' }, stages)).toEqual({ reason: { label: 'Price too high', stage_id: null, enabled: true } })
    expect(cleanReasonInput({ label: 'X', stage_id: 'lost' }, stages)).toMatchObject({ reason: { stage_id: 'lost' } })
  })
  it('rejects bad input', () => {
    expect(cleanReasonInput({ label: '' }, stages)).toHaveProperty('error')
    expect(cleanReasonInput({ label: 'x'.repeat(121) }, stages)).toHaveProperty('error')
    expect(cleanReasonInput({ label: 'X', stage_id: 'nope' }, stages)).toHaveProperty('error')
    expect(cleanReasonInput({ enabled: 'yes' }, stages, true)).toHaveProperty('error')
  })
  it('partial updates touch only what was sent', () => {
    expect(cleanReasonInput({ enabled: false }, stages, true)).toEqual({ reason: { enabled: false } })
  })
})
