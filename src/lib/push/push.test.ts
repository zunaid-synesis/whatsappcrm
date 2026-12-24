import { describe, expect, it, vi } from 'vitest'
import { encrypt } from '@/lib/whatsapp/encryption'
import { deviceLabelFromUserAgent, isAllowedPushEndpoint, isPushKey } from './endpoint'
import {
  DEFAULT_PUSH_PREFS,
  inQuietHours,
  parsePushPrefs,
  selectRecipients,
  type PushPrefs,
} from './prefs'
import {
  MAX_PUSH_FAILURES,
  buildPushPayload,
  classifyPushError,
  deliverToSubscriptions,
  notifyInboundMessage,
} from './send'

const prefs = (patch: Partial<PushPrefs> = {}): PushPrefs => ({ ...structuredClone(DEFAULT_PUSH_PREFS), ...patch })

describe('isAllowedPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/xyz',
    'https://web.push.apple.com/QOdP',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('accepts %s', (url) => expect(isAllowedPushEndpoint(url)).toBe(true))

  it.each([
    'http://fcm.googleapis.com/fcm/send/x',
    'https://evil.com/fcm.googleapis.com',
    'https://fcm.googleapis.com.evil.com/x',
    'https://notify.windows.com.attacker.net/x',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/x',
    'https://fcm.googleapis.com:8443/x',
    'https://user:pw@fcm.googleapis.com/x',
    'not a url',
    42,
    'https://fcm.googleapis.com/' + 'a'.repeat(1001),
  ])('rejects %s', (url) => expect(isAllowedPushEndpoint(url)).toBe(false))
})

describe('isPushKey / deviceLabelFromUserAgent', () => {
  it('checks base64url keys and length', () => {
    expect(isPushKey('a'.repeat(87), 80, 120)).toBe(true)
    expect(isPushKey('a+b/'.repeat(25), 80, 120)).toBe(false)
    expect(isPushKey('short', 80, 120)).toBe(false)
  })
  it('names common browsers', () => {
    expect(deviceLabelFromUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36 Edg/130.0')).toBe('Edge on Windows')
    expect(deviceLabelFromUserAgent('Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36')).toBe('Chrome on Android')
    expect(deviceLabelFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone/iPad')
    expect(deviceLabelFromUserAgent(null)).toBe('Browser on device')
  })
})

describe('parsePushPrefs', () => {
  it('fills defaults for empty or bad input', () => {
    expect(parsePushPrefs(null)).toEqual(DEFAULT_PUSH_PREFS)
    expect(parsePushPrefs('x')).toEqual(DEFAULT_PUSH_PREFS)
  })
  it('keeps valid values and drops invalid ones', () => {
    const p = parsePushPrefs({
      channels: { whatsapp: false, messenger: 'yes' },
      scope: 'mine',
      hidePreview: true,
      quiet: { enabled: true, start: '23:30', end: '25:00', tz: 'Asia/Dhaka' },
      extra: 'dropped',
    })
    expect(p.channels).toEqual({ whatsapp: false, messenger: true })
    expect(p.scope).toBe('mine')
    expect(p.hidePreview).toBe(true)
    expect(p.quiet).toEqual({ enabled: true, start: '23:30', end: '08:00', tz: 'Asia/Dhaka' })
    expect('extra' in p).toBe(false)
  })
  it('rejects unknown time zones', () => {
    expect(parsePushPrefs({ quiet: { tz: 'Mars/Base' } }).quiet.tz).toBe('UTC')
  })
})

describe('inQuietHours', () => {
  const quiet = (start: string, end: string) => prefs({ quiet: { enabled: true, start, end, tz: 'UTC' } })
  it('handles a window past midnight', () => {
    expect(inQuietHours(quiet('22:00', '08:00'), new Date('2026-01-01T23:00:00Z'))).toBe(true)
    expect(inQuietHours(quiet('22:00', '08:00'), new Date('2026-01-01T07:59:00Z'))).toBe(true)
    expect(inQuietHours(quiet('22:00', '08:00'), new Date('2026-01-01T08:00:00Z'))).toBe(false)
  })
  it('handles a same-day window', () => {
    expect(inQuietHours(quiet('12:00', '13:00'), new Date('2026-01-01T12:30:00Z'))).toBe(true)
    expect(inQuietHours(quiet('12:00', '13:00'), new Date('2026-01-01T14:00:00Z'))).toBe(false)
  })
  it('uses the person’s time zone', () => {
    const p = prefs({ quiet: { enabled: true, start: '22:00', end: '08:00', tz: 'Asia/Dhaka' } })
    // 17:00 UTC = 23:00 in Dhaka.
    expect(inQuietHours(p, new Date('2026-01-01T17:00:00Z'))).toBe(true)
  })
  it('is off when disabled', () => {
    expect(inQuietHours(prefs(), new Date('2026-01-01T23:00:00Z'))).toBe(false)
  })
})

describe('selectRecipients', () => {
  const now = new Date('2026-01-01T12:00:00Z')
  const conv = { channel: 'whatsapp' as const, assignedAgentId: 'u2', aiHandling: false }
  it('filters by channel, scope, AI and quiet hours', () => {
    const members = [
      { userId: 'u1', prefs: prefs() },
      { userId: 'u2', prefs: prefs({ scope: 'mine' }) },
      { userId: 'u3', prefs: prefs({ scope: 'mine' }) },
      { userId: 'u4', prefs: prefs({ channels: { whatsapp: false, messenger: true } }) },
      { userId: 'u5', prefs: prefs({ quiet: { enabled: true, start: '11:00', end: '13:00', tz: 'UTC' } }) },
    ]
    expect(selectRecipients(members, conv, now).map((m) => m.userId)).toEqual(['u1', 'u2'])
  })
  it('sends "mine" people unassigned conversations', () => {
    const members = [{ userId: 'u3', prefs: prefs({ scope: 'mine' }) }]
    expect(selectRecipients(members, { ...conv, assignedAgentId: null }, now)).toHaveLength(1)
  })
  it('skips AI-handled conversations only for people who asked', () => {
    const members = [
      { userId: 'a', prefs: prefs({ skipWhenAi: true }) },
      { userId: 'b', prefs: prefs() },
    ]
    expect(selectRecipients(members, { ...conv, aiHandling: true }, now).map((m) => m.userId)).toEqual(['b'])
  })
})

describe('buildPushPayload', () => {
  const base = {
    conversationId: '11111111-2222-3333-4444-555555555555',
    channel: 'messenger' as const,
    contactName: 'Rahim',
    contentType: 'text' as const,
    text: 'Hello there',
    hidePreview: false,
  }
  it('names the contact and channel and links to the chat', () => {
    const p = buildPushPayload(base)
    expect(p.title).toBe('Rahim · Messenger')
    expect(p.body).toBe('Hello there')
    expect(p.tag).toBe(base.conversationId)
    expect(p.url).toBe(`/inbox?c=${base.conversationId}`)
  })
  it('hides the text when asked', () => {
    expect(buildPushPayload({ ...base, hidePreview: true }).body).toBe('New Messenger message')
  })
  it('labels media and trims long text', () => {
    expect(buildPushPayload({ ...base, contentType: 'image', text: null }).body).toBe('📷 Photo')
    expect(buildPushPayload({ ...base, text: 'word '.repeat(100) }).body.length).toBeLessThanOrEqual(121)
  })
  it('falls back when there is no name', () => {
    expect(buildPushPayload({ ...base, contactName: null }).title).toBe('New message · Messenger')
  })
})

describe('classifyPushError', () => {
  it('treats 404/410 as gone', () => {
    expect(classifyPushError({ statusCode: 410 })).toBe('gone')
    expect(classifyPushError({ statusCode: 404 })).toBe('gone')
    expect(classifyPushError({ statusCode: 500 })).toBe('failed')
    expect(classifyPushError(new Error('timeout'))).toBe('failed')
  })
})

/** A tiny stand-in for the Supabase client: records writes, serves canned reads. */
function fakeDb(tables: Record<string, unknown[]> = {}) {
  const writes: { table: string; op: string; values?: unknown; id?: unknown }[] = []
  const from = (table: string) => {
    let op = 'select'
    let values: unknown
    const filters: [string, unknown][] = []
    const q: Record<string, unknown> = {}
    const result = () => {
      if (op !== 'select') {
        writes.push({ table, op, values, id: filters.find(([c]) => c === 'id')?.[1] })
        return { data: null, error: null }
      }
      let rows = (tables[table] ?? []) as Record<string, unknown>[]
      for (const [c, v] of filters) rows = rows.filter((r) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v))
      return { data: rows, error: null, count: rows.length }
    }
    Object.assign(q, {
      select: () => q,
      update: (v: unknown) => ((op = 'update'), (values = v), q),
      delete: () => ((op = 'delete'), q),
      eq: (c: string, v: unknown) => (filters.push([c, v]), q),
      in: (c: string, v: unknown[]) => (filters.push([c, v]), q),
      gt: () => q,
      maybeSingle: async () => {
        const r = result()
        return { ...r, data: Array.isArray(r.data) ? r.data[0] ?? null : r.data }
      },
      then: (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(result()).then(resolve, reject),
    })
    return q
  }
  return { db: { from } as never, writes }
}

const vapid = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:a@b.c' }
const sub = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  user_id: 'u1',
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: encrypt('p256dh-key'),
  auth: encrypt('auth-key'),
  failure_count: 0,
  ...patch,
})
const payload = () => ({ title: 't', body: 'b', tag: 'abc-123', url: '/inbox' })

describe('deliverToSubscriptions', () => {
  it('decrypts keys, sends, and resets on success', async () => {
    const { db, writes } = fakeDb()
    const deliver = vi.fn().mockResolvedValue({})
    const sent = await deliverToSubscriptions(db, [sub('s1')], payload, { vapid, deliver })
    expect(sent).toBe(1)
    expect(deliver.mock.calls[0][0].keys).toEqual({ p256dh: 'p256dh-key', auth: 'auth-key' })
    expect(deliver.mock.calls[0][2].topic).toBe('abc123')
    expect(writes).toEqual([{ table: 'push_subscriptions', op: 'update', values: expect.objectContaining({ failure_count: 0 }), id: 's1' }])
  })
  it('deletes gone subscriptions and counts up other failures', async () => {
    const { db, writes } = fakeDb()
    const deliver = vi.fn(async (s: { endpoint: string }) => {
      throw { statusCode: s.endpoint.endsWith('gone') ? 410 : 500 }
    })
    await deliverToSubscriptions(
      db,
      [sub('gone'), sub('flaky', { failure_count: 1 }), sub('dying', { failure_count: MAX_PUSH_FAILURES - 1 })],
      payload,
      { vapid, deliver },
    )
    expect(writes).toContainEqual({ table: 'push_subscriptions', op: 'delete', values: undefined, id: 'gone' })
    expect(writes).toContainEqual({ table: 'push_subscriptions', op: 'update', values: { failure_count: 2 }, id: 'flaky' })
    expect(writes).toContainEqual({ table: 'push_subscriptions', op: 'delete', values: undefined, id: 'dying' })
  })
  it('never calls a host outside the allow-list', async () => {
    const { db, writes } = fakeDb()
    const deliver = vi.fn()
    await deliverToSubscriptions(db, [sub('bad', { endpoint: 'https://evil.example/x' })], payload, { vapid, deliver })
    expect(deliver).not.toHaveBeenCalled()
    expect(writes[0]).toMatchObject({ op: 'delete', id: 'bad' })
  })
})

describe('notifyInboundMessage', () => {
  const env = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' }
  it('sends only to this workspace’s members who want it', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', env.VAPID_PUBLIC_KEY)
    vi.stubEnv('VAPID_PRIVATE_KEY', env.VAPID_PRIVATE_KEY)
    const { db } = fakeDb({
      profiles: [
        { user_id: 'u1', account_id: 'acc', push_prefs: null },
        { user_id: 'u2', account_id: 'acc', push_prefs: { channels: { whatsapp: false } } },
        { user_id: 'u9', account_id: 'other', push_prefs: null },
      ],
      push_subscriptions: [sub('s1'), sub('s2', { user_id: 'u2' }), sub('s9', { user_id: 'u9' })],
      conversations: [{ id: 'c1', account_id: 'acc', assigned_agent_id: null, contact: { name: 'Karim' } }],
    })
    const deliver = vi.fn().mockResolvedValue({})
    await notifyInboundMessage({
      accountId: 'acc',
      conversationId: 'c1',
      channel: 'whatsapp',
      contentType: 'text',
      text: 'Hi',
      db,
      deliver,
    })
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(deliver.mock.calls[0][0].endpoint).toContain('/s1')
    expect(JSON.parse(deliver.mock.calls[0][1])).toMatchObject({ title: 'Karim · WhatsApp', body: 'Hi', url: '/inbox?c=c1' })
    vi.unstubAllEnvs()
  })
  it('does nothing when push is not configured', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', '')
    vi.stubEnv('VAPID_PRIVATE_KEY', '')
    const deliver = vi.fn()
    const { db } = fakeDb()
    await notifyInboundMessage({ accountId: 'acc', conversationId: 'c1', channel: 'whatsapp', contentType: 'text', text: 'x', db, deliver })
    expect(deliver).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })
})
