import { describe, expect, it } from 'vitest'
import { parseMessengerEvents, previewText } from './events'

const PAGE = '111'
const USER = '999'

function body(messaging: unknown[]) {
  return { object: 'page', entry: [{ id: PAGE, time: 1, messaging }] }
}

describe('parseMessengerEvents', () => {
  it('parses a text message', () => {
    const events = parseMessengerEvents(
      body([
        {
          sender: { id: USER },
          recipient: { id: PAGE },
          timestamp: 1_700_000_000_000,
          message: { mid: 'm1', text: ' apnader delivery koto din lage? ' },
        },
      ]),
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      pageId: PAGE,
      psid: USER,
      mid: 'm1',
      replyText: 'apnader delivery koto din lage?',
      sentAt: new Date(1_700_000_000_000).toISOString(),
    })
    expect(events[0].items).toEqual([
      { messageId: 'm1', contentType: 'text', text: 'apnader delivery koto din lage?', mediaUrl: null },
    ])
  })

  it('drops echoes, reads and non-page bodies', () => {
    expect(
      parseMessengerEvents(
        body([
          { sender: { id: PAGE }, recipient: { id: USER }, message: { mid: 'e', text: 'hi', is_echo: true } },
          { sender: { id: USER }, recipient: { id: PAGE }, read: { watermark: 1 } },
        ]),
      ),
    ).toEqual([])
    expect(parseMessengerEvents({ object: 'whatsapp_business_account', entry: [] })).toEqual([])
    expect(parseMessengerEvents(null)).toEqual([])
  })

  it('maps attachments and keeps ids unique', () => {
    const [event] = parseMessengerEvents(
      body([
        {
          sender: { id: USER },
          recipient: { id: PAGE },
          timestamp: 1,
          message: {
            mid: 'm2',
            attachments: [
              { type: 'image', payload: { url: 'https://cdn/x.jpg' } },
              { type: 'file', payload: { url: 'https://cdn/a.pdf' } },
            ],
          },
        },
      ]),
    )
    expect(event.replyText).toBe('')
    expect(event.items.map((i) => [i.messageId, i.contentType, i.mediaUrl])).toEqual([
      ['m2', 'image', 'https://cdn/x.jpg'],
      ['m2:2', 'document', 'https://cdn/a.pdf'],
    ])
    expect(previewText(event.items[0])).toBe('[image]')
  })

  it('gives attachments suffixed ids when the message also has text', () => {
    const [event] = parseMessengerEvents(
      body([
        {
          sender: { id: USER },
          recipient: { id: PAGE },
          message: { mid: 'm3', text: 'see this', attachments: [{ type: 'video', payload: { url: 'v' } }] },
        },
      ]),
    )
    expect(event.items.map((i) => i.messageId)).toEqual(['m3', 'm3:1'])
  })

  it('treats a postback as text the AI can answer', () => {
    const [event] = parseMessengerEvents(
      body([
        {
          sender: { id: USER },
          recipient: { id: PAGE },
          timestamp: 5,
          postback: { mid: 'p1', title: 'Get Started', payload: 'GET_STARTED' },
        },
      ]),
    )
    expect(event).toMatchObject({ mid: 'p1', replyText: 'Get Started', replyId: null })
  })

  it('carries the tapped button id from a postback', () => {
    const [event] = parseMessengerEvents(
      body([
        {
          sender: { id: USER },
          recipient: { id: PAGE },
          postback: { mid: 'p2', title: 'Pricing', payload: 'btn_pricing' },
        },
      ]),
    )
    expect(event).toMatchObject({ replyText: 'Pricing', replyId: 'btn_pricing' })
  })

  it('carries the tapped quick-reply id', () => {
    const [event] = parseMessengerEvents(
      body([
        {
          sender: { id: USER },
          recipient: { id: PAGE },
          message: { mid: 'm9', text: 'Sales', quick_reply: { payload: 'row_sales' } },
        },
      ]),
    )
    expect(event).toMatchObject({ mid: 'm9', replyText: 'Sales', replyId: 'row_sales' })
  })

  it('has no reply id for typed text', () => {
    const [event] = parseMessengerEvents(
      body([{ sender: { id: USER }, recipient: { id: PAGE }, message: { mid: 'm10', text: 'hi' } }]),
    )
    expect(event.replyId).toBeNull()
  })
})
