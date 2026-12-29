import { describe, expect, it } from 'vitest'
import { canDecide, cleanChoices, mergeErrorCode, type ReviewSide } from './review'

const side = (o: Partial<ReviewSide>): ReviewSide => ({
  id: 'x', name: null, phone: null, email: null, company: null, source: null, stage_id: null, stage: null,
  owner_id: null, owner: null, deal_id: null, deal: null, contact_id: null, last_activity_at: null, created_at: null,
  channels: [], whatsapp_id: false, messenger_id: false, leads: 0, can_edit: true, ...o,
})

describe('who may merge', () => {
  const ctx = (role: 'owner' | 'admin' | 'agent' | 'viewer') => ({ accountId: 'a', userId: 'u', role })
  it('admins merge anything', () => {
    expect(canDecide(ctx('admin'), { a: side({ can_edit: false }), b: side({ can_edit: false }) })).toBe(true)
  })
  it('agents only records they can edit', () => {
    expect(canDecide(ctx('agent'), { a: side({}), b: side({}) })).toBe(true)
    expect(canDecide(ctx('agent'), { a: side({}), b: side({ can_edit: false }) })).toBe(false)
  })
  it('viewers never', () => {
    expect(canDecide(ctx('viewer'), { a: side({}), b: side({}) })).toBe(false)
  })
})

describe('merge choices', () => {
  const keep = side({ id: 'k', name: 'Rahim', phone: '+8801712345678', stage_id: 's1', owner_id: 'o1', deal_id: 'd1' })
  const remove = side({ id: 'r', name: 'Rahim U', email: 'r@x.com', stage_id: 's2', owner_id: null, deal_id: 'd2' })
  it('takes edited text, but stage, owner and deal only from the two records', () => {
    expect(cleanChoices('lead', keep, remove, { name: '  Rahim Uddin ', email: 'New@X.com', stage_id: 's2', owner_id: null, deal_id: 'd9' }))
      .toEqual({ name: 'Rahim Uddin', email: 'new@x.com', stage_id: 's2', owner_id: null })
  })
  it('drops phones and emails that are not real', () => {
    expect(cleanChoices('contact', keep, remove, { phone: 'call me', email: 'nope', secondary_phone: '+880 1812-345678' }))
      .toEqual({ secondary_phone: '+880 1812-345678' })
  })
  it('contacts never take lead choices', () => {
    expect(cleanChoices('contact', keep, remove, { stage_id: 's2', company: null })).toEqual({ company: null })
  })
})

it('maps database errors to codes', () => {
  expect(mergeErrorCode('ERROR: merge_two_whatsapp')).toBe('merge_two_whatsapp')
  expect(mergeErrorCode('connection reset')).toBe('merge_failed')
})
