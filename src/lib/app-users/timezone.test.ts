import { describe, expect, it } from 'vitest'
import { eventProperties, exportShiftMs, isTimeZone, mixpanelZone, normalizeMixpanelApp, profileToAppUser, toIso, tzOffsetMs, zonedToUtc } from './core'
import { exportWindow, parseExportLine, syncErrorText } from '@/lib/data-sources/core'

describe('Mixpanel time zones', () => {
  it('reads a time with no zone in the project zone', () => {
    // 15:31 in Dhaka (UTC+6) is 09:31 UTC.
    expect(toIso('2026-12-29T15:31:00', 'Asia/Dhaka')).toBe('2026-12-29T09:31:00.000Z')
    expect(toIso('2026-12-29 15:31:00', 'Asia/Dhaka')).toBe('2026-12-29T09:31:00.000Z')
    // Default stays UTC; explicit zones and epoch times are untouched.
    expect(toIso('2026-12-29T15:31:00')).toBe('2026-12-29T15:31:00.000Z')
    expect(toIso('2026-12-29T15:31:00Z', 'Asia/Dhaka')).toBe('2026-12-29T15:31:00.000Z')
    expect(toIso(1767000000, 'Asia/Dhaka')).toBe(new Date(1767000000 * 1000).toISOString())
  })

  it('handles zones with daylight saving', () => {
    expect(tzOffsetMs('Asia/Dhaka', Date.UTC(2026, 5, 1))).toBe(6 * 3600_000)
    expect(new Date(zonedToUtc(Date.UTC(2026, 6, 1, 12), 'America/New_York')).toISOString()).toBe('2026-07-01T16:00:00.000Z')
    expect(new Date(zonedToUtc(Date.UTC(2026, 0, 1, 12), 'America/New_York')).toISOString()).toBe('2026-01-01T17:00:00.000Z')
  })

  it('picks the zone from the setting, then the country', () => {
    expect(isTimeZone('Asia/Dhaka')).toBe(true)
    expect(isTimeZone('Mars/Base')).toBe(false)
    expect(mixpanelZone({ timezone: '' }, 'BD')).toBe('Asia/Dhaka')
    expect(mixpanelZone({ timezone: 'Europe/Lisbon' }, 'BD')).toBe('Europe/Lisbon')
    expect(mixpanelZone({ timezone: '' }, null)).toBe('UTC')
    expect(normalizeMixpanelApp({ timezone: 'nope' }).timezone).toBe('')
  })

  it('reads profile times in the zone, and leaves sign-up to events when asked', () => {
    const p = { distinct_id: 'u', properties: { $last_seen: '2026-12-29T15:31:00', $created: '2026-12-01T10:00:00', $email: 'A@X.com' } }
    const both = profileToAppUser(p, normalizeMixpanelApp({}), 'Asia/Dhaka')
    expect(both.last_seen_at).toBe('2026-12-29T09:31:00.000Z')
    expect(both.signed_up_at).toBe('2026-12-01T04:00:00.000Z')
    expect(profileToAppUser(p, normalizeMixpanelApp({ signup_source: 'events' }), 'Asia/Dhaka').signed_up_at).toBeNull()
  })

  it('spots exports shifted into the project zone', () => {
    const real = Date.UTC(2026, 11, 29, 9, 31)
    const shifted = Array.from({ length: 10 }, (_, i) => ({ timeMs: real + i * 60_000 + 6 * 3600_000, processedMs: real + i * 60_000 + 2000 }))
    expect(exportShiftMs(shifted, 'Asia/Dhaka')).toBe(6 * 3600_000)
    const fine = shifted.map((s) => ({ ...s, timeMs: s.timeMs - 6 * 3600_000 }))
    expect(exportShiftMs(fine, 'Asia/Dhaka')).toBe(0)
    expect(exportShiftMs(shifted.slice(0, 3), 'Asia/Dhaka')).toBe(0)
  })
})

describe('Mixpanel events', () => {
  it('defaults to every event, sign-up events and a skip list', () => {
    const c = normalizeMixpanelApp({})
    expect(c.events_mode).toBe('all')
    expect(c.signup_events).toEqual(['Sign up completed', 'Account created'])
    expect(c.skip_events).toContain('$identify')
    expect(normalizeMixpanelApp({ events_mode: 'picked', keep_days: 999 })).toMatchObject({ events_mode: 'picked', keep_days: 180 })
  })

  it('keeps every event property and the processing time', () => {
    const props: Record<string, unknown> = { time: 1767000000, distinct_id: 'u', $insert_id: 'i', mp_processing_time_ms: 1767000002000, Email: 'a@x.com' }
    for (let i = 0; i < 60; i++) props[`p${i}`] = i
    const e = parseExportLine(JSON.stringify({ event: 'Sign up completed', properties: props }))!
    expect(e.processed_ms).toBe(1767000002000)
    expect(Object.keys(e.properties)).toHaveLength(61)
    expect(e.properties.time).toBeUndefined()
    expect(Object.keys(eventProperties(e.properties, new Set(['Email'])))).toHaveLength(60)
  })

  it('keeps stored event properties under the size limit', () => {
    const big: Record<string, unknown> = {}
    for (let i = 0; i < 80; i++) big[`url_${i}`] = 'x'.repeat(500)
    const out = eventProperties(big, new Set())
    expect(new TextEncoder().encode(JSON.stringify(out)).length).toBeLessThan(16_000)
    expect(Object.values(out).every((v) => String(v).length <= 300)).toBe(true)
  })

  it('reads smaller windows when asked', () => {
    const now = new Date('2026-12-29T12:00:00Z')
    expect(exportWindow('2026-12-01', 30, now, 2)).toEqual({ from: '2026-12-01', to: '2026-12-02', next: '2026-12-03' })
    expect(exportWindow('2026-12-01', 30, now)).toEqual({ from: '2026-12-01', to: '2026-12-07', next: '2026-12-08' })
  })
})

it('shows database errors as text', () => {
  expect(syncErrorText({ message: 'new row violates check constraint', details: 'Failing row', code: '23514' })).toBe('new row violates check constraint Failing row (23514)')
  expect(syncErrorText(new Error('boom'))).toBe('boom')
})

it('turns an HTML block page into a short message', () => {
  const page = '<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry</h1><span>Error code 1020</span> Ray ID: <strong>8f1a2b3c4d5e6f70</strong></body></html>'
  expect(syncErrorText({ message: page })).toBe('Blocked by the network in front of the service "Attention Required! | Cloudflare" (error 1020) ray 8f1a2b3c4d5e6f70')
})
