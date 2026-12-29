import { describe, expect, it } from 'vitest'
import { cleanScriptInput, fillScript, firstName, scriptsFor } from './core'

const s = (o: Partial<{ id: string; stage_id: string | null; source: string | null; campaign: string | null; enabled: boolean; position: number }>) => ({
  id: 'x', stage_id: null, source: null, campaign: null, enabled: true, position: 0, ...o,
}) as never as { id: string; stage_id: string | null; source: null; campaign: string | null; enabled: boolean; position: number }

describe('scriptsFor', () => {
  const lead = { stage_id: 'new', source: 'facebook', source_detail: 'Spring Promo — Lead form' }
  it('keeps only scripts whose every condition fits, most specific first', () => {
    const list = [
      s({ id: 'any', position: 0 }),
      s({ id: 'stage', stage_id: 'new', position: 1 }),
      s({ id: 'fb', source: 'facebook' as never, position: 2 }),
      s({ id: 'promo', campaign: 'spring promo', position: 3 }),
      s({ id: 'other-stage', stage_id: 'won' }),
      s({ id: 'sheet', source: 'google_sheet' as never }),
      s({ id: 'other-campaign', campaign: 'winter' }),
      s({ id: 'off', enabled: false }),
    ]
    expect(scriptsFor(list, lead).map((x) => x.id)).toEqual(['promo', 'stage', 'fb', 'any'])
  })
  it('a campaign script never matches a lead with no source detail', () => {
    expect(scriptsFor([s({ campaign: 'promo' })], { ...lead, source_detail: null })).toEqual([])
  })
})

describe('fillScript', () => {
  it('fills known fields, uses fallbacks, flags missing ones, leaves unknown tags alone', () => {
    const parts = fillScript('Hi {{first_name}}, {{ company | your team }} — {{email}} {{weird}}', { first_name: 'Ana', company: '' })
    expect(parts).toEqual([
      { text: 'Hi ' },
      { text: 'Ana', filled: true },
      { text: ', ' },
      { text: 'your team' },
      { text: ' — ' },
      { text: '{{email}}', missing: 'email' },
      { text: ' ' },
      { text: '{{weird}}' },
    ])
  })
  it('never interprets the values', () => {
    expect(fillScript('{{name}}', { name: '<b>x</b>' })).toEqual([{ text: '<b>x</b>', filled: true }])
  })
})

describe('firstName', () => {
  it('takes the first word', () => {
    expect(firstName('  Ana  María Silva')).toBe('Ana')
    expect(firstName(null)).toBe('')
  })
})

describe('cleanScriptInput', () => {
  it('validates a new script', () => {
    expect(cleanScriptInput({ name: ' First call ', body: 'Hi\r\nthere', source: 'facebook', campaign: '  ' })).toEqual({
      script: { name: 'First call', body: 'Hi\nthere', stage_id: null, source: 'facebook', campaign: null },
    })
    expect(cleanScriptInput({ name: '', body: 'x' })).toHaveProperty('error')
    expect(cleanScriptInput({ name: 'x', body: 'x', source: 'tiktok' })).toHaveProperty('error')
    expect(cleanScriptInput({ name: 'x', body: 'x', stage_id: 'nope' })).toHaveProperty('error')
  })
  it('an update carries only what was sent', () => {
    expect(cleanScriptInput({ enabled: false }, true)).toEqual({ script: { enabled: false } })
  })
})
