import { describe, expect, it } from 'vitest'
import { callScopeOf, canSeeLead, leadScopeOf, scopeCalls, scopeLeads } from './visibility'

const fakeQuery = () => {
  const calls: [string, string][] = []
  const q = { eq(c: string, v: string) { calls.push([c, v]); return q }, calls }
  return q
}

describe('lead visibility', () => {
  const agent = leadScopeOf({ userId: 'a', permissions: [] })
  const lead = leadScopeOf({ userId: 'l', permissions: ['leads.view_all'] })
  it('agents see their own leads only', () => {
    expect(canSeeLead(agent, { owner_id: 'a' })).toBe(true)
    expect(canSeeLead(agent, { owner_id: 'b' })).toBe(false)
    expect(canSeeLead(agent, { owner_id: null })).toBe(false)
    expect(canSeeLead(lead, { owner_id: null })).toBe(true)
  })
  it('narrows queries only for own-only members', () => {
    expect(scopeLeads(fakeQuery(), agent).calls).toEqual([['owner_id', 'a']])
    expect(scopeLeads(fakeQuery(), lead).calls).toEqual([])
    expect(scopeCalls(fakeQuery(), callScopeOf({ userId: 'a', permissions: [] })).calls).toEqual([['user_id', 'a']])
    expect(scopeCalls(fakeQuery(), callScopeOf({ userId: 'a', permissions: ['calls.view_all'] })).calls).toEqual([])
  })
})
