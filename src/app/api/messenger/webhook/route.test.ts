import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  configs: [] as { verify_token: string }[],
  processed: [] as unknown[],
  afterCallbacks: [] as (() => Promise<void>)[],
}))

vi.mock('next/server', async (orig) => {
  const actual = await orig<typeof import('next/server')>()
  return { ...actual, after: (cb: () => Promise<void>) => h.afterCallbacks.push(cb) }
})
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({ select: async () => ({ data: h.configs, error: null }) }),
  }),
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => v.replace(/^enc:/, '') }))
vi.mock('@/lib/messenger/inbound', () => ({
  processMessengerEvent: async (_db: unknown, e: unknown) => {
    h.processed.push(e)
  },
}))

import { GET, POST } from './route'

const SECRET = 'app-secret'
function sign(body: string) {
  return 'sha256=' + crypto.createHmac('sha256', SECRET).update(body).digest('hex')
}

beforeEach(() => {
  process.env.META_APP_SECRET = SECRET
  h.configs = [{ verify_token: 'enc:good-token' }]
  h.processed = []
  h.afterCallbacks = []
})
afterEach(() => {
  delete process.env.META_APP_SECRET
})

describe('GET /api/messenger/webhook', () => {
  const url = (token: string) =>
    `https://x/api/messenger/webhook?hub.mode=subscribe&hub.challenge=abc&hub.verify_token=${token}`

  it('echoes the challenge for a matching verify token', async () => {
    const res = await GET(new Request(url('good-token')))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('abc')
  })

  it('rejects a wrong verify token', async () => {
    const res = await GET(new Request(url('nope')))
    expect(res.status).toBe(403)
  })
})

describe('POST /api/messenger/webhook', () => {
  const payload = JSON.stringify({
    object: 'page',
    entry: [
      {
        id: '1',
        messaging: [{ sender: { id: '2' }, recipient: { id: '1' }, timestamp: 1, message: { mid: 'm', text: 'hi' } }],
      },
    ],
  })

  it('rejects an unsigned request', async () => {
    const res = await POST(new Request('https://x', { method: 'POST', body: payload }))
    expect(res.status).toBe(401)
    expect(h.afterCallbacks).toHaveLength(0)
  })

  it('accepts a signed request and processes its messages after responding', async () => {
    const res = await POST(
      new Request('https://x', {
        method: 'POST',
        body: payload,
        headers: { 'x-hub-signature-256': sign(payload) },
      }),
    )
    expect(res.status).toBe(200)
    expect(h.afterCallbacks).toHaveLength(1)
    await h.afterCallbacks[0]()
    expect(h.processed).toHaveLength(1)
  })
})
