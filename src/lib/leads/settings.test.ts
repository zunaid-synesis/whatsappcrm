import { describe, expect, it } from 'vitest'
import { LEAD_SOURCES, cleanLeadSettings } from './core'

const members = new Set(['a', 'b'])

describe('cleanLeadSettings', () => {
  it('accepts the two switches', () => {
    expect(cleanLeadSettings({ leads_from_chats: true, lead_round_robin: false }, members)).toEqual({
      patch: { leads_from_chats: true, lead_round_robin: false },
    })
  })
  it('rejects non-boolean switches', () => {
    expect(cleanLeadSettings({ lead_round_robin: 'yes' }, members)).toHaveProperty('error')
  })
  it('keeps rotation members unique and known', () => {
    expect(cleanLeadSettings({ lead_round_robin_members: ['a', 'a', 'b'] }, members)).toEqual({ patch: { lead_round_robin_members: ['a', 'b'] } })
    expect(cleanLeadSettings({ lead_round_robin_members: ['z'] }, members)).toHaveProperty('error')
    expect(cleanLeadSettings({ lead_round_robin_members: 'a' }, members)).toHaveProperty('error')
  })
  it('allows an empty rotation list (= everyone)', () => {
    expect(cleanLeadSettings({ lead_round_robin_members: [] }, members)).toEqual({ patch: { lead_round_robin_members: [] } })
  })
  it('ignores unknown keys and rejects a missing body', () => {
    expect(cleanLeadSettings({ foo: 1 }, members)).toEqual({ patch: {} })
    expect(cleanLeadSettings(null, members)).toHaveProperty('error')
  })
  it('knows the chat source', () => {
    expect(LEAD_SOURCES).toContain('chat')
  })
})
