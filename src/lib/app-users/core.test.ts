import { describe, expect, it } from 'vitest'
import {
  accountsTimeColumn,
  bindSince,
  cleanDatabaseInput,
  cleanQuery,
  eventKey,
  mixpanelEventToApp,
  normalizeMixpanelApp,
  parseConnectionUrl,
  parseListQuery,
  profileToAppUser,
  rowTime,
  rowToAppEvent,
  rowToAppUser,
  seenSinceWhere,
  toIso,
} from './core'
import { isPrivateAddress } from './database'

describe('queries', () => {
  it('allow one read-only SELECT', () => {
    expect(cleanQuery('SELECT id, email FROM users WHERE updated_at >= :since;', ['id'])).toBe('SELECT id, email FROM users WHERE updated_at >= :since')
    expect(cleanQuery('with x as (select 1 as id) select * from x', ['id'])).toBe('with x as (select 1 as id) select * from x')
    expect(cleanQuery('DELETE FROM users', ['id'])).toHaveProperty('error')
    expect(cleanQuery('SELECT id FROM a; DROP TABLE a', ['id'])).toHaveProperty('error')
    expect(cleanQuery('SELECT id FROM a WHERE pg_sleep(10) IS NULL', ['id'])).toHaveProperty('error')
    expect(cleanQuery('SELECT id INTO OUTFILE \'/tmp/x\' FROM a', ['id'])).toHaveProperty('error')
    expect(cleanQuery('SELECT email FROM users', ['id'])).toHaveProperty('error')
    // Words inside quoted text don't count.
    expect(cleanQuery("SELECT id FROM users WHERE note <> 'please delete me'", ['id'])).toBe("SELECT id FROM users WHERE note <> 'please delete me'")
  })
  it('binds :since per engine and finds the time column', () => {
    expect(bindSince('a >= :since OR b >= :since', 'postgres')).toEqual({ sql: 'a >= $1 OR b >= $1', count: 2 })
    expect(bindSince('a >= :since OR b >= :since', 'mysql')).toEqual({ sql: 'a >= ? OR b >= ?', count: 2 })
    expect(accountsTimeColumn('select id, updated_at, created_at from u')).toBe('updated_at')
    expect(accountsTimeColumn('select id, created_at from u')).toBe('created_at')
    expect(accountsTimeColumn('select id from u')).toBeNull()
  })
  it('checks the form', () => {
    expect(cleanDatabaseInput({ engine: 'oracle', accounts_query: 'select id from u' })).toHaveProperty('error')
    expect(cleanDatabaseInput({ engine: 'mysql', accounts_query: 'select id from u', events_query: 'select user_id from e' })).toHaveProperty('error')
    expect(cleanDatabaseInput({ engine: 'mysql', accounts_query: 'select id from u', events_query: '' })).toEqual({ engine: 'mysql', ssl: 'require', accounts_query: 'select id from u', events_query: '', lookback_days: 30 })
  })
  it('reads connection addresses', () => {
    expect(parseConnectionUrl('postgres://ro:p%40ss@db.example.com/app', 'postgres')).toEqual({ host: 'db.example.com', port: 5432, user: 'ro', password: 'p@ss', database: 'app' })
    expect(parseConnectionUrl('mysql://ro:x@db.example.com:3307/app', 'mysql')).toMatchObject({ port: 3307 })
    expect(parseConnectionUrl('mysql://ro:x@db.example.com/app', 'postgres')).toHaveProperty('error')
    expect(parseConnectionUrl('postgres://db.example.com/app', 'postgres')).toHaveProperty('error')
    expect(parseConnectionUrl('not a url', 'postgres')).toHaveProperty('error')
  })
  it('refuses private and local addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(isPrivateAddress(ip)).toBe(true)
    for (const ip of ['8.8.8.8', '52.1.2.3', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false)
  })
})

describe('mapping', () => {
  it('reads dates in many shapes', () => {
    expect(toIso('2026-12-01T10:00:00')).toBe('2026-12-01T10:00:00.000Z')
    expect(toIso(1764583200)).toBe('2025-12-01T10:00:00.000Z')
    expect(toIso('1764583200000')).toBe('2025-12-01T10:00:00.000Z')
    expect(toIso(new Date('2026-01-02T00:00:00Z'))).toBe('2026-01-02T00:00:00.000Z')
    expect(toIso('nope')).toBeNull()
    expect(toIso('1970-01-01')).toBeNull()
  })
  it('turns a Mixpanel profile into an app user', () => {
    const cfg = normalizeMixpanelApp({ enabled: true })
    const u = profileToAppUser({ distinct_id: 'u1', properties: { $first_name: 'Ana', $last_name: 'Lima', $email: 'ANA@X.COM', $phone: '+8801712345678', $created: '2026-11-01T08:00:00', $last_seen: '2026-12-20T09:00:00', plan: 'pro', $os: 'iOS', $mp_lib: 'x', nested: { a: 1 } } }, cfg)
    expect(u).toMatchObject({ external_id: 'u1', name: 'Ana Lima', email: 'ana@x.com', phone: '+8801712345678', signed_up_at: '2026-11-01T08:00:00.000Z', last_seen_at: '2026-12-20T09:00:00.000Z' })
    expect(u.properties).toEqual({ plan: 'pro', $os: 'iOS' })
  })
  it('turns database rows into users and events', () => {
    expect(rowToAppUser({ id: 42, name: 'Bo', email: 'b@x.com', created_at: new Date('2026-12-01T00:00:00Z'), plan: 'free' })).toMatchObject({ external_id: '42', name: 'Bo', signed_up_at: '2026-12-01T00:00:00.000Z', properties: { plan: 'free' } })
    expect(rowToAppUser({ name: 'no id' })).toBeNull()
    const e = rowToAppEvent({ user_id: 42, name: 'Meeting ended', occurred_at: '2026-12-02T10:00:00Z', duration_seconds: '1830', recording_url: 'https://r.example.com/1.mp3', transcript: 'Hello', room: 'A' })
    expect(e).toMatchObject({ user_external_id: '42', duration_seconds: 1830, recording_url: 'https://r.example.com/1.mp3', transcript: 'Hello', properties: { room: 'A' } })
    expect(e!.external_id).toBe(eventKey(['42', 'Meeting ended', '2026-12-02T10:00:00.000Z']))
    expect(rowToAppEvent({ user_id: 1, name: 'x', occurred_at: '2026-12-02T10:00:00Z', recording_url: 'http://insecure' })!.recording_url).toBeNull()
    expect(rowToAppEvent({ user_id: 1, name: 'x' })).toBeNull()
    expect(rowTime({ updated_at: '2026-12-02T00:00:00Z', created_at: '2026-12-03T00:00:00Z' }, ['updated_at'])).toBe('2026-12-02T00:00:00.000Z')
  })
  it('reads duration, recording and transcript from Mixpanel events', () => {
    const cfg = normalizeMixpanelApp({ enabled: true, events: ['Meeting Ended'], duration_property: 'duration_ms', duration_unit: 'milliseconds', recording_property: 'rec', transcript_property: 'text' })
    const e = mixpanelEventToApp({ external_id: 'ins1', name: 'Meeting Ended', occurred_at: '2026-12-02T10:00:00.000Z', distinct_ids: ['u1'], properties: { duration_ms: 90500, rec: 'https://x/y.m4a', text: 'Hi there', host: 'Sam' } }, 'u1', cfg)
    expect(e).toMatchObject({ user_external_id: 'u1', duration_seconds: 90.5, recording_url: 'https://x/y.m4a', transcript: 'Hi there', properties: { host: 'Sam' } })
  })
  it('config defaults and limits', () => {
    const c = normalizeMixpanelApp({ events: ['a', 'a', ' b ', 3], lookback_days: 9999, duration_unit: 'hours' })
    expect(c).toMatchObject({ enabled: false, events: ['a', 'b'], lookback_days: 30, duration_unit: 'seconds', email_property: '$email' })
    expect(seenSinceWhere('2026-12-01T00:00:00Z')).toBe('properties["$last_seen"] >= datetime(1796083200)')
  })
  it('reads list filters safely', () => {
    expect(parseListQuery(new URLSearchParams('q=ana%25,(x)&signed=7&active=5&sort=last_seen&linked=no&page=2'))).toEqual({ q: 'ana   x', source: null, linked: 'no', signed: 7, active: null, sort: 'last_seen', page: 2 })
  })
})
