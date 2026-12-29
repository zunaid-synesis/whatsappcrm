import { describe, expect, it } from 'vitest'
import { callPatchFromEvent, cleanConnectionInput, cleanPhoneEvent, statusOf, type ConnectionRow } from './core'

const row = (o: Partial<ConnectionRow> = {}): ConnectionRow => ({
  id: 'c', user_id: 'u', provider: '3CX', external_user_id: '201', api_key_enc: 'enc', api_key_hint: 'a1b2', api_secret_enc: null,
  enabled: true, updated_at: '2026-12-29T00:00:00Z', updated_by: 'u', last_event_at: null, ...o,
})

describe('statusOf', () => {
  it('never carries the key, only its last characters', () => {
    const s = statusOf('u', row())
    expect(s).toMatchObject({ connected: true, key_hint: '…a1b2', has_secret: false, external_user_id: '201' })
    expect(JSON.stringify(s)).not.toContain('enc')
  })
  it('not set up / paused', () => {
    expect(statusOf('u', null)).toMatchObject({ connected: false, enabled: false, updated_at: null })
    expect(statusOf('u', row({ enabled: false })).connected).toBe(false)
  })
})

describe('cleanConnectionInput', () => {
  it('a blank key box keeps the saved key; null removes it', () => {
    expect(cleanConnectionInput({ api_key: '   ', external_user_id: ' 201 ' })).toEqual({ input: { external_user_id: '201' } })
    expect(cleanConnectionInput({ api_key: null })).toEqual({ input: { api_key: null } })
    expect(cleanConnectionInput({ api_key: 'sk_live_123' })).toEqual({ input: { api_key: 'sk_live_123' } })
  })
  it('rejects bad values', () => {
    expect(cleanConnectionInput({ external_user_id: 'has space' })).toHaveProperty('error')
    expect(cleanConnectionInput({ api_key: 'a b' })).toHaveProperty('error')
    expect(cleanConnectionInput({ provider: 'x'.repeat(41) })).toHaveProperty('error')
    expect(cleanConnectionInput({ enabled: 'yes' })).toHaveProperty('error')
  })
})

describe('cleanPhoneEvent', () => {
  it('reads an event, with the agent as text, number or object', () => {
    const e = cleanPhoneEvent({ event: 'call.ended', call_id: 987, agent: { extension: 201 }, number: '01712345678', duration_seconds: 63.4, ended_at: 1767000000, recording_url: 'https://pbx.example.com/r/1.mp3' })
    expect(e).toMatchObject({ event: { event: 'call.ended', call_id: '987', agent: '201', duration_seconds: 63, recording_url: 'https://pbx.example.com/r/1.mp3' } })
    expect('event' in e && e.event.ended_at).toBe(new Date(1767000000 * 1000).toISOString())
    expect(cleanPhoneEvent({ event: 'call.started', call_id: 'x', agent: '201' })).toHaveProperty('event')
  })
  it('a CRM call id is enough without the agent', () => {
    expect(cleanPhoneEvent({ event: 'call.answered', call_id: 'x', crm_call_id: '00000000-0000-4000-8000-000000000001' })).toHaveProperty('event')
  })
  it('rejects bad events', () => {
    expect(cleanPhoneEvent({ event: 'call.exploded', call_id: 'x', agent: '1' })).toHaveProperty('error')
    expect(cleanPhoneEvent({ event: 'call.ended', agent: '1' })).toHaveProperty('error')
    expect(cleanPhoneEvent({ event: 'call.ended', call_id: 'x' })).toHaveProperty('error')
    expect(cleanPhoneEvent({ event: 'call.ended', call_id: 'x', agent: '1', recording_url: 'http://insecure/r.mp3' })).toHaveProperty('error')
    expect(cleanPhoneEvent({ event: 'call.ended', call_id: 'x', agent: '1', recording_url: 'javascript:alert(1)' })).toHaveProperty('error')
  })
})

describe('callPatchFromEvent', () => {
  it('fills in only what the event carries', () => {
    const e = cleanPhoneEvent({ event: 'call.recording', call_id: 'x', agent: '1', recording_url: 'https://a.b/c' })
    expect('event' in e && callPatchFromEvent(e.event)).toEqual({ external_call_id: 'x', recording_url: 'https://a.b/c' })
    const end = cleanPhoneEvent({ event: 'call.ended', call_id: 'x', agent: '1', direction: 'inbound' })
    expect('event' in end && callPatchFromEvent(end.event)).toMatchObject({ direction: 'inbound', ended_at: expect.any(String) })
  })
})
