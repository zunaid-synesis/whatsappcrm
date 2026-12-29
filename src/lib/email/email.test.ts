import { describe, expect, it, vi } from 'vitest'
import {
  addressList,
  baseSubject,
  cleanEmailSettings,
  cleanSendInput,
  fillPlaceholders,
  headerValue,
  htmlToText,
  isEmail,
  messageIds,
  parseAddress,
  replySubject,
  stripQuoted,
  textToHtml,
  withSignature,
} from './core'
import { checkSendGridKey, sendGridMail, SendGridError } from './sendgrid'

const UUID = '11111111-2222-4333-8444-555555555555'

describe('addresses', () => {
  it('parses name and address', () => {
    expect(parseAddress('"Jane Doe" <Jane@Example.com>')).toEqual({ email: 'jane@example.com', name: 'Jane Doe' })
    expect(parseAddress('bob@x.io')).toEqual({ email: 'bob@x.io', name: null })
    expect(parseAddress('nonsense')).toBeNull()
    expect(parseAddress('')).toBeNull()
  })
  it('splits lists, keeping quoted commas', () => {
    expect(addressList('"Doe, Jane" <jane@x.com>, bob@y.com')).toEqual(['jane@x.com', 'bob@y.com'])
  })
  it('validates', () => {
    expect(isEmail('a@b.co')).toBe(true)
    expect(isEmail('a@b')).toBe(false)
    expect(isEmail(5)).toBe(false)
  })
})

describe('subjects', () => {
  it('adds Re: once', () => {
    expect(replySubject('Pricing')).toBe('Re: Pricing')
    expect(replySubject('RE: Pricing')).toBe('RE: Pricing')
    expect(replySubject('')).toBe('')
  })
  it('compares without prefixes', () => {
    expect(baseSubject('Re: Fwd: Pricing')).toBe('pricing')
  })
})

describe('reply text', () => {
  it('cuts the quoted earlier message', () => {
    const text = 'Sounds good, call me tomorrow.\n\nOn Mon, 1 Jan 2026 at 10:00, Sales <s@x.com> wrote:\n> Hi Jane\n> Here are the prices'
    expect(stripQuoted(text)).toBe('Sounds good, call me tomorrow.')
  })
  it('handles Outlook headers and wrapped "wrote:"', () => {
    expect(stripQuoted('Yes please\n\nFrom: Sales\nSent: Monday\nTo: Jane\nSubject: Hi\n\nold')).toBe('Yes please')
    expect(stripQuoted('Ok\n\nOn Mon, 1 Jan 2026, Sales <s@x.com>\nwrote:\n> old')).toBe('Ok')
    expect(stripQuoted('Thanks\n-----Original Message-----\nold')).toBe('Thanks')
  })
  it('keeps the whole text when nothing is quoted', () => {
    expect(stripQuoted('Just this')).toBe('Just this')
  })
})

describe('html', () => {
  it('escapes and links', () => {
    const html = textToHtml('<b>hi</b>\nsee https://x.com/a.')
    expect(html).toContain('&lt;b&gt;hi&lt;/b&gt;<br>')
    expect(html).toContain('<a href="https://x.com/a">https://x.com/a</a>.')
  })
  it('turns html into text', () => {
    expect(htmlToText('<style>p{}</style><p>Hello&nbsp;<b>Jane</b></p><p>Bye</p>')).toBe('Hello Jane\nBye')
  })
})

describe('headers', () => {
  const headers = 'Message-ID:\r\n <abc@mail.x.com>\r\nIn-Reply-To: <id1@y.com>\r\nSubject: Hi'
  it('reads folded headers and ids', () => {
    expect(messageIds(headerValue(headers, 'Message-ID'))).toEqual(['<abc@mail.x.com>'])
    expect(headerValue(headers, 'In-Reply-To')).toBe('<id1@y.com>')
    expect(headerValue(headers, 'X-Nope')).toBeNull()
  })
})

describe('placeholders and signature', () => {
  it('fills contact fields', () => {
    expect(fillPlaceholders('Hi {{contact.first_name}} from {{ contact.company }}{{x.y}}', { name: 'Jane Doe', company: 'Acme' })).toBe('Hi Jane from Acme')
  })
  it('adds the signature', () => {
    expect(withSignature('Hello', 'Sam')).toBe('Hello\n\n--\nSam')
    expect(withSignature('Hello', '  ')).toBe('Hello')
  })
})

describe('input checks', () => {
  it('settings need a key the first time', () => {
    expect(cleanEmailSettings({ from_email: 'a@b.co' }, false)).toHaveProperty('error')
    expect(cleanEmailSettings({ from_email: 'a@b.co' }, true)).toEqual({ settings: { from_email: 'a@b.co', from_name: null, reply_to: null, signature: null } })
    expect(cleanEmailSettings({ api_key: 'nope', from_email: 'a@b.co' }, true)).toHaveProperty('error')
    expect(cleanEmailSettings({ api_key: 'SG.abcdefghijkl.mnopqrstuvwxyz', from_email: 'A@B.co', reply_to: 'bad' }, false)).toHaveProperty('error')
  })
  it('send needs contact, subject and text', () => {
    expect(cleanSendInput({ contact_id: UUID, subject: ' Hi ', text: ' Body ' })).toEqual({ input: { contact_id: UUID, lead_id: null, subject: 'Hi', text: 'Body', html: null, reply_to_id: null } })
    expect(cleanSendInput({ contact_id: 'x', subject: 'Hi', text: 'B' })).toHaveProperty('error')
    expect(cleanSendInput({ contact_id: UUID, subject: '', text: 'B' })).toHaveProperty('error')
  })
})

describe('sendgrid', () => {
  it('posts the mail and returns the message id', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202, headers: { 'x-message-id': 'abc' } }))
    const id = await sendGridMail({
      apiKey: 'SG.k',
      from: { email: 'a@b.co', name: 'A' },
      to: { email: 'c@d.co' },
      replyTo: 'r@b.co',
      subject: 'S',
      text: 'T',
      html: '<p>T</p>',
      headers: { 'In-Reply-To': '<x@y>' },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(id).toBe('abc')
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    const body = JSON.parse(String(init.body))
    expect(body.reply_to).toEqual({ email: 'r@b.co' })
    expect(body.headers['In-Reply-To']).toBe('<x@y>')
    expect(body.content[0].type).toBe('text/plain')
  })
  it('explains an unverified sender', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ errors: [{ message: 'The from address does not match a verified Sender Identity.' }] }), { status: 403 }))
    await expect(
      sendGridMail({ apiKey: 'k', from: { email: 'a@b.co' }, to: { email: 'c@d.co' }, subject: 'S', text: 'T', html: 'T', fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(/verified sender/i)
    await expect(
      sendGridMail({ apiKey: 'k', from: { email: 'a@b.co' }, to: { email: 'c@d.co' }, subject: 'S', text: 'T', html: 'T', fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toBeInstanceOf(SendGridError)
  })
  it('checks the key scopes', async () => {
    const ok = vi.fn(async () => new Response(JSON.stringify({ scopes: ['mail.send'] }), { status: 200 }))
    expect(await checkSendGridKey('k', ok as unknown as typeof fetch)).toEqual({ ok: true })
    const noSend = vi.fn(async () => new Response(JSON.stringify({ scopes: ['stats.read'] }), { status: 200 }))
    expect((await checkSendGridKey('k', noSend as unknown as typeof fetch)).ok).toBe(false)
    const bad = vi.fn(async () => new Response('{}', { status: 401 }))
    expect((await checkSendGridKey('k', bad as unknown as typeof fetch)).ok).toBe(false)
  })
})
