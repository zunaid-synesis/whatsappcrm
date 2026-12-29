import { describe, expect, it } from 'vitest'
import { agentScore, assign, balanceCounts, buildPrompt, cleanAssignments, evenCounts, fixCounts, parseSuggestion, scoreCounts, type AgentStats, type BatchLead } from './core'

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const C = 'cccccccc-0000-4000-8000-000000000003'
const lead = (i: number, source = 'manual', owner_id: string | null = null): BatchLead => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, source, owner_id })
const sum = (c: Record<string, number>) => Object.values(c).reduce((s, n) => s + n, 0)
const stats = (id: string, o: Partial<AgentStats> = {}): AgentStats => ({ user_id: id, name: id.slice(0, 1), open_leads: 10, follow_ups_due: 0, won_90d: 0, lost_90d: 0, won_by_source: {}, closed_by_source: {}, ...o })

describe('counts', () => {
  it('evenly: differ by at most one and add up', () => {
    expect(evenCounts(10, [A, B, C])).toEqual({ [A]: 4, [B]: 3, [C]: 3 })
    expect(evenCounts(2, [A, B, C])).toEqual({ [A]: 1, [B]: 1, [C]: 0 })
  })
  it('even out workload: fills the emptiest first', () => {
    expect(balanceCounts(6, [A, B], { [A]: 10, [B]: 4 })).toEqual({ [A]: 0, [B]: 6 })
    expect(balanceCounts(10, [A, B], { [A]: 10, [B]: 4 })).toEqual({ [A]: 2, [B]: 8 })
  })
  it('fixCounts scales to the total', () => {
    expect(sum(fixCounts({ [A]: 50, [B]: 30, [C]: 20 }, 7, [A, B, C]))).toBe(7)
    expect(fixCounts({ [A]: 3, [B]: 1 }, 4, [A, B])).toEqual({ [A]: 3, [B]: 1 })
    expect(fixCounts({}, 4, [A, B])).toEqual({ [A]: 2, [B]: 2 })
    expect(fixCounts({ [A]: -5, [B]: 'x' as unknown as number }, 3, [A, B])).toEqual({ [A]: 2, [B]: 1 })
  })
})

describe('assign', () => {
  it('fills each agent up to their count, in order', () => {
    const out = assign([lead(1), lead(2), lead(3)], { [A]: 2, [B]: 1 })
    expect(out.filter((x) => x.owner_id === A)).toHaveLength(2)
    expect(out.filter((x) => x.owner_id === B)).toHaveLength(1)
  })
  it('keeps leads already with the right person and honours source preferences', () => {
    const out = assign([lead(1, 'manual', B), lead(2, 'facebook'), lead(3, 'manual')], { [A]: 1, [B]: 2 }, { [A]: ['facebook'] })
    expect(out).toEqual([
      { lead_id: lead(1).id, owner_id: B },
      { lead_id: lead(2).id, owner_id: A },
      { lead_id: lead(3).id, owner_id: B },
    ])
  })
  it('leaves leads out when counts run short (by hand)', () => {
    expect(assign([lead(1), lead(2), lead(3)], { [A]: 1 })).toHaveLength(1)
  })
})

describe('scores', () => {
  it('more room and better results score higher; a backlog scores lower', () => {
    const busy = stats(A, { open_leads: 30, follow_ups_due: 10 })
    const free = stats(B, { open_leads: 2, won_90d: 6, lost_90d: 4 })
    expect(agentScore(free, 16)).toBeGreaterThan(agentScore(busy, 16))
    const c = scoreCounts(20, [busy, free])
    expect(sum(c)).toBe(20)
    expect(c[B]).toBeGreaterThan(c[A])
  })
})

describe('AI suggestion', () => {
  it('prompt carries numbers only, no lead details', () => {
    const p = buildPrompt([stats(A, { won_90d: 3, lost_90d: 1, won_by_source: { facebook: 3 }, closed_by_source: { facebook: 4 } })], { total: 5, by_source: { facebook: 5 } }, 'English')
    const facts = JSON.parse(p.user)
    expect(facts.leads_to_share).toBe(5)
    expect(facts.agents[0]).toMatchObject({ id: A, win_rate_percent: 75, win_rate_by_source_percent: { facebook: 75 } })
    expect(p.system).toContain('exactly 5')
  })
  it('reads the reply, drops unknown agents and fixes the total', () => {
    const text = 'Here you go: {"summary":"Ana has room.","agents":[{"id":"' + A + '","count":8,"prefer_sources":["facebook","hack"],"reason":"Fewest open leads."},{"id":"' + B + '","count":4},{"id":"evil","count":99}]}'
    const s = parseSuggestion(text, [A, B], 6, ['facebook'])
    expect(s).not.toBeNull()
    expect(sum(s!.counts)).toBe(6)
    expect(s!.counts[A]).toBe(4)
    expect(s!.prefer[A]).toEqual(['facebook'])
    expect(s!.reasons[A]).toBe('Fewest open leads.')
    expect(s!.summary).toBe('Ana has room.')
  })
  it('rejects replies it cannot use', () => {
    expect(parseSuggestion('no idea', [A], 3, [])).toBeNull()
    expect(parseSuggestion('{"agents":[{"id":"x","count":3}]}', [A], 3, [])).toBeNull()
    expect(parseSuggestion('{broken', [A], 3, [])).toBeNull()
  })
})

describe('cleanAssignments', () => {
  it('only to allowed members (or nobody), no repeats', () => {
    const ok = new Set([A])
    expect(cleanAssignments([{ lead_id: lead(1).id, owner_id: A }, { lead_id: lead(2).id, owner_id: null }], ok)).toHaveLength(2)
    expect(cleanAssignments([{ lead_id: lead(1).id, owner_id: B }], ok)).toHaveProperty('error')
    expect(cleanAssignments([{ lead_id: lead(1).id, owner_id: A }, { lead_id: lead(1).id, owner_id: A }], ok)).toHaveProperty('error')
    expect(cleanAssignments([], ok)).toHaveProperty('error')
  })
})
