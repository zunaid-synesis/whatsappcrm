import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MESSENGER_TEXT_LIMIT,
  MessengerApiError,
  messagingTypeFor,
  sendMessengerText,
  splitMessengerText,
} from './api'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('splitMessengerText', () => {
  it('keeps short text whole', () => {
    expect(splitMessengerText('hello')).toEqual(['hello'])
  })

  it('splits long text at word breaks within the limit', () => {
    const text = Array.from({ length: 600 }, (_, i) => `word${i}`).join(' ')
    const parts = splitMessengerText(text)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MESSENGER_TEXT_LIMIT)
    expect(parts.join(' ')).toBe(text)
  })
})

describe('messagingTypeFor', () => {
  const now = Date.parse('2026-12-23T12:00:00Z')
  it('is RESPONSE inside 24h', () => {
    expect(messagingTypeFor('2026-12-23T00:00:00Z', now)).toEqual({ messaging_type: 'RESPONSE' })
  })
  it('uses the HUMAN_AGENT tag after 24h', () => {
    expect(messagingTypeFor('2026-12-21T00:00:00Z', now)).toEqual({
      messaging_type: 'MESSAGE_TAG',
      tag: 'HUMAN_AGENT',
    })
  })
  it('is RESPONSE when unknown', () => {
    expect(messagingTypeFor(null, now)).toEqual({ messaging_type: 'RESPONSE' })
  })
})

describe('sendMessengerText', () => {
  it('posts to the Send API with the page token and returns the mid', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ recipient_id: '9', message_id: 'mid.1' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const id = await sendMessengerText({ pageAccessToken: 'tok', psid: '9', text: 'hi' })
    expect(id).toBe('mid.1')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/me\/messages$/)
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body)).toEqual({
      recipient: { id: '9' },
      messaging_type: 'RESPONSE',
      message: { text: 'hi' },
    })
  })

  it('throws MessengerApiError with Meta’s message on failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'outside allowed window', code: 10, error_subcode: 2018278 } }),
      }),
    )
    const err = await sendMessengerText({ pageAccessToken: 't', psid: '9', text: 'x' }).catch((e) => e)
    expect(err).toBeInstanceOf(MessengerApiError)
    expect(err.message).toBe('outside allowed window')
    expect(err.code).toBe(10)
  })
})
