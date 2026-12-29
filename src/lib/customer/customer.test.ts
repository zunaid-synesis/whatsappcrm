import { describe, expect, it } from 'vitest'
import { appActivityText, buildBriefingPrompt, cleanBriefing, cleanNoteText, hasBriefingFacts, messageGroups, preview, sortNotes, sortTimeline, type BriefingFacts } from './core'
import { triggerMatches } from '@/lib/automations/engine'
import type { Automation } from '@/types'

describe('notes', () => {
  it('validates text', () => {
    expect(cleanNoteText('  hi ')).toBe('hi')
    expect(cleanNoteText('   ')).toBeNull()
    expect(cleanNoteText('x'.repeat(5001))).toBeNull()
    expect(cleanNoteText(5)).toBeNull()
  })
  it('puts pinned first, then newest', () => {
    const n = sortNotes([
      { id: 'a', pinned: false, created_at: '2026-01-03' },
      { id: 'b', pinned: true, created_at: '2026-01-01' },
      { id: 'c', pinned: false, created_at: '2026-01-05' },
    ])
    expect(n.map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('timeline', () => {
  it('groups messages per conversation per day', () => {
    const rows = [
      { id: '1', conversation_id: 'c1', sender_type: 'customer', content_type: 'text', content_text: 'Hi there', created_at: '2026-03-01T09:00:00Z' },
      { id: '2', conversation_id: 'c1', sender_type: 'agent', content_type: 'text', content_text: 'Hello!', created_at: '2026-03-01T09:05:00Z' },
      { id: '3', conversation_id: 'c1', sender_type: 'customer', content_type: 'image', content_text: null, created_at: '2026-03-02T10:00:00Z' },
      { id: '4', conversation_id: 'c2', sender_type: 'customer', content_type: 'text', content_text: 'From FB', created_at: '2026-03-01T11:00:00Z' },
    ]
    const g = sortTimeline(messageGroups(rows, new Map([['c2', 'messenger']]), 'UTC'))
    expect(g).toHaveLength(3)
    expect(g[0]).toMatchObject({ body: '[image]', meta: { count: 1, channel: 'whatsapp', from_customer: true } })
    expect(g[1]).toMatchObject({ body: 'From FB', meta: { channel: 'messenger' } })
    expect(g[2]).toMatchObject({ body: 'Hello!', at: '2026-03-01T09:05:00Z', meta: { count: 2, inbound: 1, outbound: 1, from_customer: false }, link: { conversation_id: 'c1' } })
  })
  it('splits days in the viewer time zone', () => {
    const rows = [
      { id: '1', conversation_id: 'c1', sender_type: 'customer', content_type: 'text', content_text: 'a', created_at: '2026-03-01T20:00:00Z' },
      { id: '2', conversation_id: 'c1', sender_type: 'customer', content_type: 'text', content_text: 'b', created_at: '2026-03-02T02:00:00Z' },
    ]
    expect(messageGroups(rows, new Map(), 'UTC')).toHaveLength(2)
    expect(messageGroups(rows, new Map(), 'America/New_York')).toHaveLength(1)
  })
  it('shortens previews', () => {
    expect(preview({ content_type: 'text', content_text: 'a  b\nc' })).toBe('a b c')
    expect(preview({ content_type: 'text', content_text: 'x'.repeat(200) })).toHaveLength(140)
  })
})

describe('briefing', () => {
  const facts: BriefingFacts = {
    name: 'Rahim',
    company: 'Acme',
    phone: '+8801',
    email: null,
    tags: ['VIP'],
    lead: { stage: 'Contacted', source: 'facebook', source_detail: 'Spring form', owner: 'Nadia', follow_up_at: '2026-03-03T10:00:00Z', value: '500 USD', answers: { Budget: '$500' }, created_at: '2026-03-01T00:00:00Z' },
    notes: [{ at: '2026-03-02T00:00:00Z', text: 'Wants a demo', pinned: true }],
    calls: [{ at: '2026-03-02T09:00:00Z', outcome: 'Interested', note: 'call back Tuesday' }],
    meetings: [],
    deals: [],
    messages: [{ at: '2026-03-01T09:00:00Z', from: 'customer', text: 'Price?' }],
  }
  it('puts the facts in the prompt', () => {
    const p = buildBriefingPrompt(facts, 'Spanish', new Date('2026-03-04T00:00:00Z'))
    expect(p.system).toContain('Spanish')
    expect(p.system).toContain('2026-03-04')
    for (const s of ['Rahim (Acme)', 'VIP', 'Contacted', 'Spring form', 'Nadia', 'Budget: $500', '[pinned]: Wants a demo', 'Interested — call back Tuesday', 'Customer: Price?']) expect(p.user).toContain(s)
  })
  it('knows when there is nothing to say', () => {
    expect(hasBriefingFacts(facts)).toBe(true)
    expect(hasBriefingFacts({ ...facts, lead: null, notes: [], calls: [], messages: [] })).toBe(false)
  })
  it('cleans markdown out of the reply', () => {
    expect(cleanBriefing('## Summary\n**Rahim** is keen.\n\n\n\nNext: call')).toBe('Summary\nRahim is keen.\n\nNext: call')
  })
})

describe('lead triggers', () => {
  const auto = (trigger_type: string, trigger_config: Record<string, unknown>) => ({ trigger_type, trigger_config }) as unknown as Automation
  it('filters stage changes by stage', () => {
    expect(triggerMatches(auto('lead_stage_changed', {}), { stage_id: 's1' })).toBe(true)
    expect(triggerMatches(auto('lead_stage_changed', { stage_id: 's1' }), { stage_id: 's1' })).toBe(true)
    expect(triggerMatches(auto('lead_stage_changed', { stage_id: 's1' }), { stage_id: 's2' })).toBe(false)
  })
  it('filters calls by outcome', () => {
    expect(triggerMatches(auto('call_outcome', {}), { call_outcome: 'busy' })).toBe(true)
    expect(triggerMatches(auto('call_outcome', { outcome: 'interested' }), { call_outcome: 'busy' })).toBe(false)
    expect(triggerMatches(auto('call_outcome', {}), {})).toBe(false)
  })
  it('fires lead_created always', () => {
    expect(triggerMatches(auto('lead_created', {}), { lead_id: 'l1' })).toBe(true)
  })
})

describe('app activity in the briefing', () => {
  const v = { value_bool: null, value_num: null, value_time: null, value_text: null }
  it('turns values into short lines and skips empty ones', () => {
    expect(appActivityText('Signed up', 'happened', { ...v, value_bool: true, value_time: '2026-12-01T10:00:00Z' })).toBe('Signed up: yes (first 2026-12-01)')
    expect(appActivityText('Logins', 'count', { ...v, value_num: 4 })).toBe('Logins: 4')
    expect(appActivityText('Last seen', 'last_time', { ...v, value_time: '2026-12-20T08:15:00Z' })).toBe('Last seen: 2026-12-20 08:15')
    expect(appActivityText('Plan', 'text', v)).toBeNull()
    expect(appActivityText('Plan', 'text', null)).toBeNull()
  })
})
