// Pure parsing of Messenger webhook payloads (object: 'page').
// https://developers.facebook.com/docs/messenger-platform/reference/webhook-events

export type MessengerContentType = 'text' | 'image' | 'video' | 'audio' | 'document' | 'location'

/** One stored inbound item: a text, or one attachment of a message. */
export interface MessengerInboundItem {
  /** Unique per item: the message mid, suffixed for extra attachments. */
  messageId: string
  contentType: MessengerContentType
  text: string | null
  mediaUrl: string | null
}

export interface MessengerInboundEvent {
  pageId: string
  psid: string
  /** ISO time the customer sent it. */
  sentAt: string
  /** The message mid (or postback mid). */
  mid: string
  items: MessengerInboundItem[]
  /** Text the AI should answer: typed text, quick-reply or button title. */
  replyText: string
  /** Set when the customer tapped a button / quick reply we sent: the id
   *  we gave that choice. Flows and automations route on it. */
  replyId: string | null
}

interface RawAttachment {
  type?: string
  payload?: { url?: string; title?: string; coordinates?: { lat?: number; long?: number } } | null
  title?: string
}

interface RawMessaging {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: {
    mid?: string
    text?: string
    is_echo?: boolean
    attachments?: RawAttachment[]
    quick_reply?: { payload?: string }
  }
  postback?: { mid?: string; title?: string; payload?: string }
  delivery?: { mids?: string[]; watermark?: number }
  read?: { watermark?: number }
}

interface RawBody {
  object?: string
  entry?: { id?: string; time?: number; messaging?: RawMessaging[] }[]
}

function attachmentItem(att: RawAttachment, messageId: string): MessengerInboundItem | null {
  const url = att.payload?.url ?? null
  switch (att.type) {
    case 'image':
      return { messageId, contentType: 'image', text: null, mediaUrl: url }
    case 'video':
      return { messageId, contentType: 'video', text: null, mediaUrl: url }
    case 'audio':
      return { messageId, contentType: 'audio', text: null, mediaUrl: url }
    case 'file':
      return { messageId, contentType: 'document', text: null, mediaUrl: url }
    case 'location': {
      const c = att.payload?.coordinates
      const where = c?.lat != null && c?.long != null ? `${c.lat}, ${c.long}` : ''
      return {
        messageId,
        contentType: 'text',
        text: `[location] ${att.title ?? ''} ${where}`.replace(/\s+/g, ' ').trim(),
        mediaUrl: null,
      }
    }
    default:
      // fallback (shared links), template, unknown → keep what we can.
      return url || att.title
        ? {
            messageId,
            contentType: 'text',
            text: [att.title, url].filter(Boolean).join(' '),
            mediaUrl: null,
          }
        : null
  }
}

/**
 * The tapped choice's id. The Page's own "Get Started" button (conventional
 * payload GET_STARTED) isn't one of our choices: it's treated as plain text
 * so the AI agent and keyword triggers still answer it.
 */
function choiceId(payload: string | undefined): string | null {
  const id = payload?.trim()
  if (!id || id.toUpperCase() === 'GET_STARTED') return null
  return id
}

/**
 * Customer messages and postbacks from a webhook body. Echoes (messages
 * the Page itself sent), reads and deliveries are dropped.
 */
export function parseMessengerEvents(body: unknown): MessengerInboundEvent[] {
  const b = body as RawBody
  if (!b || b.object !== 'page' || !Array.isArray(b.entry)) return []
  const out: MessengerInboundEvent[] = []
  for (const entry of b.entry) {
    for (const m of entry?.messaging ?? []) {
      const psid = m.sender?.id
      const pageId = m.recipient?.id ?? entry.id
      if (!psid || !pageId || psid === pageId) continue
      const sentAt = new Date(m.timestamp ?? Date.now()).toISOString()

      if (m.message && !m.message.is_echo && m.message.mid) {
        const mid = m.message.mid
        const items: MessengerInboundItem[] = []
        const text = m.message.text?.trim() || null
        if (text) items.push({ messageId: mid, contentType: 'text', text, mediaUrl: null })
        ;(m.message.attachments ?? []).forEach((att, i) => {
          const id = items.length === 0 && i === 0 ? mid : `${mid}:${i + 1}`
          const item = attachmentItem(att, id)
          if (item) items.push(item)
        })
        if (items.length === 0) continue
        const replyId = choiceId(m.message.quick_reply?.payload)
        out.push({ pageId, psid, sentAt, mid, items, replyText: text ?? '', replyId })
        continue
      }

      if (m.postback) {
        const title = m.postback.title?.trim() || m.postback.payload?.trim() || ''
        if (!title) continue
        const mid = m.postback.mid || `postback:${psid}:${m.timestamp ?? Date.now()}`
        out.push({
          pageId,
          psid,
          sentAt,
          mid,
          items: [{ messageId: mid, contentType: 'text', text: title, mediaUrl: null }],
          replyText: title,
          replyId: choiceId(m.postback.payload),
        })
      }
    }
  }
  return out
}

/** Conversation preview for an item. */
export function previewText(item: MessengerInboundItem): string {
  return item.text || `[${item.contentType}]`
}

/**
 * A delivery or read receipt for messages the Page sent to one person.
 * Messenger reports reads only as a watermark: everything sent up to that
 * time has been read. Deliveries carry the message ids when Meta has them.
 */
export interface MessengerReceipt {
  pageId: string
  psid: string
  status: 'delivered' | 'read'
  /** ISO time: messages sent up to here are delivered / read. */
  watermark: string
  mids: string[]
}

/** Delivery and read receipts from a webhook body. */
export function parseMessengerReceipts(body: unknown): MessengerReceipt[] {
  const b = body as RawBody
  if (!b || b.object !== 'page' || !Array.isArray(b.entry)) return []
  const out: MessengerReceipt[] = []
  for (const entry of b.entry) {
    for (const m of entry?.messaging ?? []) {
      const psid = m.sender?.id
      const pageId = m.recipient?.id ?? entry.id
      if (!psid || !pageId || psid === pageId) continue
      const receipt = m.read ?? m.delivery
      if (!receipt || typeof receipt.watermark !== 'number') continue
      out.push({
        pageId,
        psid,
        status: m.read ? 'read' : 'delivered',
        watermark: new Date(receipt.watermark).toISOString(),
        mids: m.delivery?.mids?.filter((x) => typeof x === 'string') ?? [],
      })
    }
  }
  return out
}
