import { describe, it, expect } from 'vitest'
import { buildSystemPrompt, HANDOFF_SENTINEL } from './defaults'

describe('buildSystemPrompt', () => {
  it('auto-reply hands off only on an explicit request for a human', () => {
    const p = buildSystemPrompt({ userPrompt: null, mode: 'auto_reply' })
    expect(p).toContain('Hand off ONLY when the customer asks to talk to a human')
    expect(p).toContain(HANDOFF_SENTINEL)
    expect(p).not.toMatch(/Prefer handing off/)
    expect(p).not.toMatch(/upset or complaining/)
  })

  it('knowledge gaps do not trigger a handoff in auto-reply', () => {
    const p = buildSystemPrompt({ userPrompt: null, mode: 'auto_reply', knowledge: ['Shipping takes 3 days.'] })
    const kb = p.slice(p.indexOf('Knowledge base'))
    expect(kb).not.toContain(HANDOFF_SENTINEL)
    expect(kb).toContain('ask to talk to a team member')
  })

  it('mirrors English, Bangla and Banglish in both modes', () => {
    for (const mode of ['draft', 'auto_reply'] as const) {
      const p = buildSystemPrompt({ userPrompt: null, mode })
      expect(p).toContain('Bengali script')
      expect(p).toContain('Banglish')
    }
  })

  it('draft mode never mentions the handoff sentinel', () => {
    expect(buildSystemPrompt({ userPrompt: 'We sell shoes.', mode: 'draft' })).not.toContain(HANDOFF_SENTINEL)
  })
})
