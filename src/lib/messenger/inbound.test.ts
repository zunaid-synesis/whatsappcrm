import { beforeEach, describe, expect, it, vi } from 'vitest'

const flows = vi.fn()
const resume = vi.fn()
const runAutomations = vi.fn()
const aiReply = vi.fn()
const mirror = vi.fn()
const lookupName = vi.fn()

vi.mock('@/lib/flows/engine', () => ({ dispatchInboundToFlows: (...a: unknown[]) => flows(...a) }))
vi.mock('@/lib/automations/engine', () => ({
  resumeAwaitingReply: (...a: unknown[]) => resume(...a),
  runAutomationsForTrigger: (...a: unknown[]) => runAutomations(...a),
}))
vi.mock('@/lib/ai/auto-reply', () => ({ dispatchInboundToAiReply: (...a: unknown[]) => aiReply(...a) }))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn() }))
vi.mock('@/lib/conversations/first-inbound', () => ({ claimFirstInboundMessage: vi.fn(async () => false) }))
vi.mock('@/lib/conversations/reopen', () => ({ reopenClosedConversation: vi.fn() }))
vi.mock('./api', () => ({ getMessengerUserName: (...a: unknown[]) => lookupName(...a) }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (v: string) => `dec:${v}` }))
vi.mock('./mirror', () => ({ mirrorMessengerMedia: (...a: unknown[]) => mirror(...a) }))
vi.mock('./config', () => ({
  findMessengerConfigByPage: vi.fn(async () => ({
    account_id: 'acc',
    user_id: 'owner',
    page_access_token: 'enc',
  })),
}))

import { processMessengerEvent } from './inbound'
import type { MessengerInboundEvent } from './events'

/** Minimal Supabase stand-in: existing contact + conversation, inserts succeed. */
function fakeDb(contactName: string | null = 'Ann') {
  const nameUpdates: { patch: unknown; or: string }[] = []
  const upserts: unknown[] = []
  const mediaUpdates: unknown[] = []
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order']) c[m] = () => c
    c.maybeSingle = async () => result
    c.limit = async () => ({ data: [{ id: 'conv1', status: 'open' }] })
    return c
  }
  const db = {
    from(table: string) {
      if (table === 'contacts') {
        const c = chain({ data: { id: 'c1', name: contactName } })
        c.update = (patch: unknown) => {
          const u: Record<string, unknown> = {}
          u.eq = () => u
          u.or = (filter: string) => {
            nameUpdates.push({ patch, or: filter })
            return u
          }
          u.select = async () => ({ data: [{ id: 'c1' }], error: null })
          return u
        }
        return c
      }
      if (table === 'conversations') return chain(null)
      if (table === 'messages') {
        return {
          upsert(rows: { message_id: string }[]) {
            upserts.push(rows)
            return {
              select: async () => ({
                data: rows.map((r, i) => ({ id: `row${i}`, message_id: r.message_id })),
                error: null,
              }),
            }
          },
          update(patch: unknown) {
            return {
              eq: async (_col: string, id: string) => {
                mediaUpdates.push({ id, patch })
                return { error: null }
              },
            }
          },
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
    rpc: async () => ({ error: null }),
    storage: {},
  }
  return { db, upserts, mediaUpdates, nameUpdates }
}

function event(over: Partial<MessengerInboundEvent> = {}): MessengerInboundEvent {
  return {
    pageId: 'P',
    psid: 'U',
    sentAt: '2026-12-23T10:00:00.000Z',
    mid: 'm1',
    items: [{ messageId: 'm1', contentType: 'text', text: 'Sales', mediaUrl: null }],
    replyText: 'Sales',
    replyId: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  flows.mockResolvedValue({ consumed: false })
  resume.mockResolvedValue(false)
  runAutomations.mockResolvedValue(undefined)
})

describe('processMessengerEvent dispatch', () => {
  it('sends typed text through flows, automations, then the AI', async () => {
    const { db } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event())
    expect(flows.mock.calls[0][0]).toMatchObject({
      accountId: 'acc',
      contactId: 'c1',
      conversationId: 'conv1',
      message: { kind: 'text', text: 'Sales', meta_message_id: 'm1' },
    })
    expect(runAutomations.mock.calls.map((c) => c[0].triggerType)).toEqual([
      'new_message_received',
      'keyword_match',
    ])
    expect(aiReply).toHaveBeenCalledTimes(1)
  })

  it('routes a button tap to flows as an interactive reply and skips the AI', async () => {
    const { db, upserts } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event({ replyId: 'btn_sales' }))
    expect(flows.mock.calls[0][0].message).toEqual({
      kind: 'interactive_reply',
      reply_id: 'btn_sales',
      reply_title: 'Sales',
      meta_message_id: 'm1',
    })
    expect((upserts[0] as Record<string, unknown>[])[0]).toMatchObject({
      content_type: 'interactive',
      interactive_reply_id: 'btn_sales',
    })
    expect(runAutomations.mock.calls.map((c) => c[0].triggerType)).toContain('interactive_reply')
    expect(aiReply).not.toHaveBeenCalled()
  })

  it('stops content triggers and the AI when a flow consumes the message', async () => {
    flows.mockResolvedValue({ consumed: true })
    const { db } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event())
    expect(resume).not.toHaveBeenCalled()
    expect(runAutomations).not.toHaveBeenCalled()
    expect(aiReply).not.toHaveBeenCalled()
  })

  it('lets a parked automation take the reply instead of the AI', async () => {
    resume.mockResolvedValue(true)
    const { db } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event())
    expect(runAutomations).not.toHaveBeenCalled()
    expect(aiReply).not.toHaveBeenCalled()
  })

  it('points an attachment row at our stored copy', async () => {
    mirror.mockResolvedValue('/api/media/chat-media/account-acc/inbound/1-image.jpg')
    const { db, mediaUpdates } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event({
      replyText: '',
      items: [{ messageId: 'm1', contentType: 'image', text: null, mediaUrl: 'https://scontent.xx.fbcdn.net/a.jpg' }],
    }))
    expect(mirror.mock.calls[0][0]).toMatchObject({
      accountId: 'acc',
      messageId: 'm1',
      url: 'https://scontent.xx.fbcdn.net/a.jpg',
    })
    expect(mediaUpdates).toEqual([
      { id: 'row0', patch: { media_url: '/api/media/chat-media/account-acc/inbound/1-image.jpg' } },
    ])
  })

  it('keeps the CDN link when the copy fails', async () => {
    mirror.mockResolvedValue(null)
    const { db, mediaUpdates } = fakeDb()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event({
      replyText: '',
      items: [{ messageId: 'm1', contentType: 'image', text: null, mediaUrl: 'https://scontent.xx.fbcdn.net/a.jpg' }],
    }))
    expect(mediaUpdates).toEqual([])
  })

  it('retries the name for a contact still called "Messenger user"', async () => {
    lookupName.mockResolvedValue('Rahim Uddin')
    const { db, nameUpdates } = fakeDb('Messenger user')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event())
    expect(lookupName).toHaveBeenCalledWith('U', 'dec:enc')
    expect(nameUpdates).toEqual([
      { patch: { name: 'Rahim Uddin' }, or: 'name.is.null,name.eq."",name.eq."Messenger user"' },
    ])
  })

  it('leaves a contact alone when Facebook still gives no name', async () => {
    lookupName.mockResolvedValue(null)
    const { db, nameUpdates } = fakeDb('Messenger user')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event())
    expect(nameUpdates).toEqual([])
  })

  it('never looks up a contact that already has a name', async () => {
    const { db } = fakeDb('Ann')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await processMessengerEvent(db as any, event())
    expect(lookupName).not.toHaveBeenCalled()
  })
})
