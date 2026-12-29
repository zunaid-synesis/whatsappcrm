import { describe, expect, it } from 'vitest'
import {
  cleanFieldInput,
  cleanMixpanelInput,
  cleanWebhookPayload,
  computeField,
  engageWhere,
  exportWindow,
  leadKeyMap,
  engageWhereAny,
  matchProperties,
  normalizeMixpanel,
  propertyLabel,
  sameMatching,
  matchKey,
  matchValues,
  neededEvents,
  neededProfileProps,
  parseExportLine,
  type ActivityField,
  type StoredEvent,
} from './core'

const NOW = new Date('2026-12-28T12:00:00Z')
const field = (f: Partial<ActivityField>): ActivityField => ({ id: 'f', label: 'F', kind: 'happened', event_name: 'Meeting', property: null, lookback_days: null, enabled: true, ...f })
const ev = (name: string, at: string, properties: Record<string, unknown> = {}): StoredEvent => ({ name, occurred_at: at, properties })

describe('cleanMixpanelInput', () => {
  const ok = { region: 'eu', project_id: '123', username: 'u.sa', secret: 's', match_mode: 'profile_property', lead_field: 'phone', property: '$phone', lookback_days: 30, sync_every_minutes: 60 }
  it('accepts a full form (older single-rule shape)', () => {
    expect(cleanMixpanelInput(ok, false)).toMatchObject({ config: { region: 'eu', project_id: '123', match: [{ field: 'phone', property: '$phone' }], lookback_days: 30 }, secret: 's', enabled: true })
  })
  it('matches by phone, email or both', () => {
    const both = cleanMixpanelInput({ ...ok, match: [{ field: 'phone', property: '$phone' }, { field: 'email', property: '$email' }, { field: 'phone', property: 'x' }] }, true)
    expect(both).toMatchObject({ config: { match: [{ field: 'phone', property: '$phone' }, { field: 'email', property: '$email' }] } })
    expect(cleanMixpanelInput({ ...ok, match: [{ field: 'email', property: 'email' }] }, true)).toMatchObject({ config: { match: [{ field: 'email', property: 'email' }] } })
    expect(cleanMixpanelInput({ ...ok, match: [] }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, match: [{ field: 'email', property: '' }] }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, match: [{ field: 'app_user_id', property: 'id' }] }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, match_mode: 'distinct_id', match: [{ field: 'app_user_id' }, { field: 'email', property: '$email' }] }, true)).toMatchObject({
      config: { match: [{ field: 'app_user_id', property: null }, { field: 'email', property: null }] },
    })
  })
  it('reads older saved configs', () => {
    expect(normalizeMixpanel({ match_mode: 'profile_property', lead_field: 'email', property: '$email' }).match).toEqual([{ field: 'email', property: '$email' }])
    expect(normalizeMixpanel(null).match).toEqual([{ field: 'phone', property: '$phone' }, { field: 'email', property: '$email' }])
    expect(normalizeMixpanel({ match_mode: 'distinct_id', match: [{ field: 'phone', property: '$phone' }] }).match).toEqual([{ field: 'phone', property: null }])
  })
  it('knows when matching changed', () => {
    const a = normalizeMixpanel({ project_id: '1' })
    expect(sameMatching(a, { ...a, lookback_days: 5 })).toBe(true)
    expect(sameMatching(a, { ...a, match: [a.match[0]] })).toBe(false)
    expect(matchProperties(a)).toEqual(['$phone', '$email'])
  })
  it('keeps a saved secret when the box is empty', () => {
    expect(cleanMixpanelInput({ ...ok, secret: '' }, true)).toMatchObject({ secret: null })
    expect(cleanMixpanelInput({ ...ok, secret: '' }, false)).toHaveProperty('error')
  })
  it('refuses bad values', () => {
    expect(cleanMixpanelInput({ ...ok, project_id: 'abc' }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, region: 'mars' }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, property: '' }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, lookback_days: 999 }, true)).toHaveProperty('error')
    expect(cleanMixpanelInput({ ...ok, sync_every_minutes: 7 }, true)).toHaveProperty('error')
  })
  it('distinct_id mode needs no property', () => {
    expect(cleanMixpanelInput({ ...ok, match_mode: 'distinct_id', property: '' }, true)).toMatchObject({ config: { match: [{ field: 'phone', property: null }] } })
  })
})

describe('matching', () => {
  it('phones match in any format', () => {
    expect(matchKey('phone', '+880 1712-345678', 'BD')).toBe(matchKey('phone', '01712345678', 'BD'))
    expect(matchKey('email', ' A@B.com ', 'BD')).toBe('a@b.com')
    expect(matchKey('app_user_id', ' U-1 ', 'BD')).toBe('u-1')
    expect(matchKey('phone', '12', 'BD')).toBeNull()
  })
  it('sends every spelling of a phone to Mixpanel', () => {
    const v = matchValues('phone', { id: 'l', phone: '+8801712345678', email: null, app_user_id: null }, 'BD')
    expect(v).toEqual(expect.arrayContaining(['8801712345678', '01712345678', '+8801712345678']))
  })
  it('a key shared by two leads matches neither', () => {
    const m = leadKeyMap('email', [
      { id: 'a', phone: null, email: 'x@y.com', app_user_id: null },
      { id: 'b', phone: null, email: 'X@y.com', app_user_id: null },
      { id: 'c', phone: null, email: 'c@y.com', app_user_id: null },
    ], 'BD')
    expect(m.has('x@y.com')).toBe(false)
    expect(m.get('c@y.com')).toBe('c')
  })
  it('quotes values in the where expression', () => {
    expect(engageWhere('$phone', ['1', 'a"b'])).toBe('properties["$phone"] == "1" or properties["$phone"] == "a\\"b"')
  })
  it('looks up phone and email in one query', () => {
    expect(engageWhereAny([{ property: '$phone', values: ['1'] }, { property: '$email', values: ['a@b.c'] }])).toBe('(properties["$phone"] == "1") or (properties["$email"] == "a@b.c")')
    expect(engageWhereAny([{ property: '$phone', values: [] }, { property: '$email', values: ['a@b.c'] }])).toBe('properties["$email"] == "a@b.c"')
  })
  it('makes readable labels from property names', () => {
    expect(propertyLabel('$first_name')).toBe('First name')
    expect(propertyLabel('planTier')).toBe('Plan tier')
    expect(propertyLabel('app.version')).toBe('App version')
  })
})

describe('export lines', () => {
  it('reads an event', () => {
    const e = parseExportLine(JSON.stringify({ event: 'Meeting', properties: { time: 1766923200, distinct_id: 'u1', $user_id: 'u1', $insert_id: 'ins', plan: 'pro', mp_lib: 'web' } }))
    expect(e).toEqual({ external_id: 'ins', name: 'Meeting', occurred_at: '2025-12-28T12:00:00.000Z', distinct_ids: ['u1'], properties: { $user_id: 'u1', plan: 'pro' }, processed_ms: null })
  })
  it('accepts millisecond times and makes an id without $insert_id', () => {
    const e = parseExportLine(JSON.stringify({ event: 'X', properties: { time: 1766923200000, distinct_id: 7 } }))
    expect(e?.occurred_at).toBe('2025-12-28T12:00:00.000Z')
    expect(e?.external_id).toBe('X|1766923200000|7')
  })
  it('skips junk', () => {
    expect(parseExportLine('')).toBeNull()
    expect(parseExportLine('{oops')).toBeNull()
    expect(parseExportLine(JSON.stringify({ event: 'X', properties: { distinct_id: 'u' } }))).toBeNull()
    expect(parseExportLine(JSON.stringify({ event: 'X', properties: { time: 5 } }))).toBeNull()
  })
})

describe('exportWindow', () => {
  it('first sync starts at the lookback, 7 days at a time', () => {
    expect(exportWindow(null, 30, NOW)).toEqual({ from: '2026-11-28', to: '2026-12-04', next: '2026-12-05' })
  })
  it('caught up: re-reads yesterday and today', () => {
    expect(exportWindow('2026-12-28', 30, NOW)).toEqual({ from: '2026-12-27', to: '2026-12-28', next: '2026-12-28' })
  })
  it('never reads past today', () => {
    expect(exportWindow('2026-12-25', 30, NOW)).toEqual({ from: '2026-12-25', to: '2026-12-28', next: '2026-12-28' })
  })
})

describe('computeField', () => {
  const events = [ev('Meeting', '2026-12-01T10:00:00Z', { slot: '2026-12-02T09:00:00Z' }), ev('Meeting', '2026-12-20T10:00:00Z', { slot: 'tomorrow' }), ev('Install', '2026-11-01T00:00:00Z')]
  it('happened, count, first and last', () => {
    expect(computeField(field({ kind: 'happened', event_name: 'Install' }), events, {}, NOW).value_bool).toBe(true)
    expect(computeField(field({ kind: 'happened', event_name: 'Purchase' }), events, {}, NOW).value_bool).toBe(false)
    expect(computeField(field({ kind: 'count' }), events, {}, NOW).value_num).toBe(2)
    expect(computeField(field({ kind: 'first_time' }), events, {}, NOW).value_time).toBe('2026-12-01T10:00:00Z')
    expect(computeField(field({ kind: 'last_time' }), events, {}, NOW).value_time).toBe('2026-12-20T10:00:00Z')
    expect(computeField(field({ kind: 'first_time', event_name: 'Purchase' }), events, {}, NOW).value_time).toBeNull()
  })
  it('a lookback only counts recent events', () => {
    expect(computeField(field({ kind: 'count', lookback_days: 14 }), events, {}, NOW).value_num).toBe(1)
  })
  it('event property from the latest event; dates become times', () => {
    expect(computeField(field({ kind: 'event_property', property: 'slot' }), events, {}, NOW).value_text).toBe('tomorrow')
    const onlyFirst = [events[0]]
    expect(computeField(field({ kind: 'event_property', property: 'slot' }), onlyFirst, {}, NOW).value_time).toBe('2026-12-02T09:00:00.000Z')
  })
  it('profile values keep their type', () => {
    expect(computeField(field({ kind: 'profile_property', event_name: null, property: 'plan' }), [], { plan: 'pro' }, NOW).value_text).toBe('pro')
    expect(computeField(field({ kind: 'profile_property', event_name: null, property: 'seats' }), [], { seats: 5 }, NOW).value_num).toBe(5)
    expect(computeField(field({ kind: 'profile_property', event_name: null, property: 'x' }), [], {}, NOW)).toEqual({ value_bool: null, value_num: null, value_time: null, value_text: null })
  })
  it('lists the events and profile properties the fields need', () => {
    const fs = [field({ event_name: 'B' }), field({ event_name: 'A' }), field({ event_name: 'C', enabled: false }), field({ kind: 'profile_property', event_name: null, property: 'plan' })]
    expect(neededEvents(fs)).toEqual(['A', 'B'])
    expect(neededProfileProps(fs, '$phone')).toEqual(['$phone', 'plan'])
  })
})

describe('cleanFieldInput', () => {
  it('needs an event name, and a property where it reads one', () => {
    expect(cleanFieldInput({ label: 'Installed', kind: 'happened', event_name: 'Install' })).toMatchObject({ field: { event_name: 'Install', property: null } })
    expect(cleanFieldInput({ label: 'Installed', kind: 'happened' })).toHaveProperty('error')
    expect(cleanFieldInput({ label: 'Slot', kind: 'event_property', event_name: 'M' })).toHaveProperty('error')
    expect(cleanFieldInput({ label: 'Plan', kind: 'profile_property', property: 'plan', event_name: 'ignored', lookback_days: 5 })).toMatchObject({ field: { event_name: null, lookback_days: null } })
    expect(cleanFieldInput({ label: '', kind: 'count', event_name: 'M' })).toHaveProperty('error')
    expect(cleanFieldInput({ label: 'X', kind: 'count', event_name: 'M', lookback_days: 0 })).toHaveProperty('error')
  })
})

describe('cleanWebhookPayload', () => {
  it('accepts events and profile values', () => {
    const r = cleanWebhookPayload({ lead: { phone: '+8801712345678' }, events: [{ name: 'Meeting', time: 1766923200, properties: { a: 1, b: { deep: true } } }], profile: { plan: 'pro' } })
    expect(r).toMatchObject({ payload: { lead: { phone: '+8801712345678', email: null }, events: [{ name: 'Meeting', time: '2025-12-28T12:00:00.000Z', id: 'Meeting|2025-12-28T12:00:00.000Z', properties: { a: 1 } }], profile: { plan: 'pro' } } })
  })
  it('refuses empty or bad payloads', () => {
    expect(cleanWebhookPayload(null)).toHaveProperty('error')
    expect(cleanWebhookPayload({ lead: {}, events: [{ name: 'X' }] })).toHaveProperty('error')
    expect(cleanWebhookPayload({ lead: { email: 'a@b.c' } })).toHaveProperty('error')
    expect(cleanWebhookPayload({ lead: { email: 'a@b.c' }, events: [{ name: 'X', time: 'not a date' }] })).toHaveProperty('error')
    expect(cleanWebhookPayload({ lead: { email: 'a@b.c' }, events: Array.from({ length: 101 }, () => ({ name: 'X' })) })).toHaveProperty('error')
  })
})
