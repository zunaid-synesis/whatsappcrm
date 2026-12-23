import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MESSENGER_TEXT_LIMIT,
  MessengerApiError,
  messagingTypeFor,
  sendMessengerChoices,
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

function okFetch() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ recipient_id: '9', message_id: 'mid.x' }),
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const sentBodies = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.map((c) => JSON.parse((c[1] as { body: string }).body))

describe('sendMessengerChoices', () => {
  const target = { pageAccessToken: 'tok', psid: '42' }

  it('sends up to 3 choices with short text as a button template', async () => {
    const f = okFetch()
    await sendMessengerChoices({
      ...target,
      text: 'Pick one',
      choices: [
        { id: 'a', title: 'Sales' },
        { id: 'b', title: 'A very long support button title' },
      ],
    })
    const [body] = sentBodies(f)
    expect(body.message.attachment.payload).toEqual({
      template_type: 'button',
      text: 'Pick one',
      buttons: [
        { type: 'postback', title: 'Sales', payload: 'a' },
        { type: 'postback', title: 'A very long support…', payload: 'b' },
      ],
    })
  })

  it('uses quick replies for more than 3 choices', async () => {
    const f = okFetch()
    const choices = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, title: `Row ${i}` }))
    await sendMessengerChoices({ ...target, text: 'Menu', choices })
    const [body] = sentBodies(f)
    expect(body.message.text).toBe('Menu')
    expect(body.message.quick_replies).toHaveLength(5)
    expect(body.message.quick_replies[0]).toEqual({ content_type: 'text', title: 'Row 0', payload: 'r0' })
  })

  it('uses quick replies when the text is too long for a button template', async () => {
    const f = okFetch()
    await sendMessengerChoices({ ...target, text: 'x'.repeat(700), choices: [{ id: 'a', title: 'OK' }] })
    const [body] = sentBodies(f)
    expect(body.message.quick_replies).toHaveLength(1)
  })

  it('refuses more than 13 choices', async () => {
    okFetch()
    const choices = Array.from({ length: 14 }, (_, i) => ({ id: `r${i}`, title: `R${i}` }))
    await expect(sendMessengerChoices({ ...target, text: 'Menu', choices })).rejects.toBeInstanceOf(
      MessengerApiError,
    )
  })
})

describe('automated sends and the 24h window', () => {
  const now = Date.parse('2026-12-23T12:00:00Z')

  it('blocks a bot send after 24h without calling Meta', async () => {
    const f = okFetch()
    await expect(
      sendMessengerText({
        pageAccessToken: 'tok',
        psid: '42',
        text: 'hi',
        automated: true,
        lastCustomerMessageAt: '2026-12-21T00:00:00Z',
        now,
      }),
    ).rejects.toThrow(/human agent/)
    expect(f).not.toHaveBeenCalled()
  })

  it('lets an agent send after 24h with the HUMAN_AGENT tag', async () => {
    const f = okFetch()
    await sendMessengerText({
      pageAccessToken: 'tok',
      psid: '42',
      text: 'hi',
      lastCustomerMessageAt: '2026-12-21T00:00:00Z',
      now,
    })
    expect(sentBodies(f)[0]).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' })
  })

  it('lets a bot send inside 24h', async () => {
    const f = okFetch()
    await sendMessengerText({
      pageAccessToken: 'tok',
      psid: '42',
      text: 'hi',
      automated: true,
      lastCustomerMessageAt: '2026-12-23T11:00:00Z',
      now,
    })
    expect(sentBodies(f)[0]).toMatchObject({ messaging_type: 'RESPONSE' })
  })
})
