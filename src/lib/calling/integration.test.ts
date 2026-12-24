import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  deliverable: true,
  calls: [] as { url: string; init: { headers: Record<string, string>; body: string; redirect: string } }[],
  response: { ok: true, status: 200, text: async () => '' } as { ok: boolean; status: number; text: () => Promise<string> },
  throwErr: null as Error | null,
}))

vi.mock('@/lib/webhooks/ssrf', () => ({ isDeliverableUrl: async () => h.deliverable }))
vi.mock('@/lib/webhooks/pinned-fetch', () => ({
  pinnedFetch: async (url: string, init: never) => {
    h.calls.push({ url, init })
    if (h.throwErr) throw h.throwErr
    return h.response
  },
}))

import { isAllowedIntegrationUrl, sendCallRequest, type CallRequestPayload } from './integration'

const payload: CallRequestPayload = {
  event: 'call.requested',
  requested_at: '2026-12-24T10:00:00.000Z',
  number: '+8801712345678',
  contact: { id: 'c1', name: 'Rahim' },
  agent: { id: 'u1', name: 'Ann', email: 'ann@example.com', extension: '201' },
  conversation_id: null,
}

beforeEach(() => {
  h.deliverable = true
  h.calls = []
  h.response = { ok: true, status: 200, text: async () => '' }
  h.throwErr = null
})

describe('isAllowedIntegrationUrl', () => {
  it('needs https and a public address', async () => {
    expect(await isAllowedIntegrationUrl('https://pbx.example.com/call')).toBe(true)
    expect(await isAllowedIntegrationUrl('http://pbx.example.com/call')).toBe(false)
    expect(await isAllowedIntegrationUrl('not a url')).toBe(false)
    h.deliverable = false
    expect(await isAllowedIntegrationUrl('https://10.0.0.5/call')).toBe(false)
  })
})

describe('sendCallRequest', () => {
  it('signs the exact body and refuses redirects', async () => {
    const r = await sendCallRequest('https://pbx.example.com/call', 'sekret', payload, () => 1_700_000_000_000)
    expect(r).toEqual({ ok: true, status: 200 })
    const { init } = h.calls[0]
    expect(init.redirect).toBe('manual')
    const expected = createHmac('sha256', 'sekret').update(`1700000000.${init.body}`).digest('hex')
    expect(init.headers['X-Wacrm-Signature']).toBe(`t=1700000000,v1=${expected}`)
    expect(JSON.parse(init.body)).toEqual(payload)
  })

  it('never sends to a private address', async () => {
    h.deliverable = false
    const r = await sendCallRequest('https://internal.example.com/', 's', payload)
    expect(r.ok).toBe(false)
    expect(h.calls).toHaveLength(0)
  })

  it("surfaces the phone system's error to the agent", async () => {
    h.response = { ok: false, status: 409, text: async () => 'Extension   201 is busy' }
    expect(await sendCallRequest('https://pbx.example.com/', 's', payload)).toEqual({
      ok: false,
      error: 'Phone system answered 409: Extension 201 is busy',
    })
  })

  it('reports timeouts plainly', async () => {
    h.throwErr = Object.assign(new Error('t'), { name: 'TimeoutError' })
    expect(await sendCallRequest('https://pbx.example.com/', 's', payload)).toEqual({
      ok: false,
      error: 'The phone system did not answer in time',
    })
  })
})
