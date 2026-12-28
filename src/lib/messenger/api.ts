import { metaApiBase } from '@/lib/whatsapp/meta-version'

// Facebook Messenger Platform client (Send API + Page helpers).
// https://developers.facebook.com/docs/messenger-platform/reference/send-api

/** Messenger rejects text over 2000 characters; longer replies are split. */
export const MESSENGER_TEXT_LIMIT = 2000

/** Standard messaging window: replies within 24h of the customer's last
 *  message go out as RESPONSE; later agent replies need the HUMAN_AGENT
 *  tag (allowed up to 7 days, and only once Meta approves the app for it). */
export const MESSENGER_WINDOW_MS = 24 * 60 * 60 * 1000

export type MessengerAttachmentType = 'image' | 'video' | 'audio' | 'file'

export class MessengerApiError extends Error {
  readonly code: number | null
  readonly subcode: number | null
  readonly status: number
  constructor(message: string, status: number, code: number | null, subcode: number | null) {
    super(message)
    this.name = 'MessengerApiError'
    this.status = status
    this.code = code
    this.subcode = subcode
  }
}

async function graphFetch<T>(
  path: string,
  accessToken: string,
  init: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(`${metaApiBase()}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    data = null
  }
  if (!res.ok) {
    const err = (data as { error?: { message?: string; code?: number; error_subcode?: number } })
      ?.error
    throw new MessengerApiError(
      err?.message || `Messenger API request failed (HTTP ${res.status})`,
      res.status,
      err?.code ?? null,
      err?.error_subcode ?? null,
    )
  }
  return data as T
}

/** Split text into chunks Messenger accepts, preferring line/word breaks. */
export function splitMessengerText(text: string, limit = MESSENGER_TEXT_LIMIT): string[] {
  const chunks: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    let cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '))
    if (cut < limit * 0.5) cut = limit
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) chunks.push(rest)
  return chunks
}

export interface MessengerSendTarget {
  pageAccessToken: string
  psid: string
  /** When the customer last wrote. Past 24h, the HUMAN_AGENT tag is used. */
  lastCustomerMessageAt?: string | null
  now?: number
  /** Bot sends (flows, automations, AI) may only go out inside the 24h
   *  window: Meta reserves the HUMAN_AGENT tag for real people. */
  automated?: boolean
}

/** messaging_type (+ tag) for a send, from the 24h window. */
export function messagingTypeFor(
  lastCustomerMessageAt: string | null | undefined,
  now: number = Date.now(),
): { messaging_type: 'RESPONSE' | 'MESSAGE_TAG'; tag?: 'HUMAN_AGENT' } {
  const t = lastCustomerMessageAt ? Date.parse(lastCustomerMessageAt) : NaN
  if (!Number.isNaN(t) && now - t > MESSENGER_WINDOW_MS) {
    return { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' }
  }
  return { messaging_type: 'RESPONSE' }
}

interface SendResponse {
  recipient_id?: string
  message_id?: string
}

/** True when the customer last wrote more than 24 hours ago. */
export function outsideMessengerWindow(
  lastCustomerMessageAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  return messagingTypeFor(lastCustomerMessageAt, now).messaging_type === 'MESSAGE_TAG'
}

async function sendMessage(target: MessengerSendTarget, message: unknown): Promise<string> {
  if (target.automated && outsideMessengerWindow(target.lastCustomerMessageAt, target.now)) {
    throw new MessengerApiError(
      'The customer last wrote over 24 hours ago, so Messenger only allows a human agent to reply',
      400,
      null,
      null,
    )
  }
  const data = await graphFetch<SendResponse>('/me/messages', target.pageAccessToken, {
    method: 'POST',
    body: {
      recipient: { id: target.psid },
      ...messagingTypeFor(target.lastCustomerMessageAt, target.now),
      message,
    },
  })
  if (!data?.message_id) {
    throw new MessengerApiError('Messenger did not return a message id', 502, null, null)
  }
  return data.message_id
}

/** Send text (split if needed). Returns the id of the last message sent. */
export async function sendMessengerText(
  target: MessengerSendTarget & { text: string },
): Promise<string> {
  const parts = splitMessengerText(target.text)
  if (parts.length === 0) throw new MessengerApiError('Message text is empty', 400, null, null)
  let lastId = ''
  for (const part of parts) {
    lastId = await sendMessage(target, { text: part })
  }
  return lastId
}

/** Send an image / video / audio / file by public URL. */
export async function sendMessengerAttachment(
  target: MessengerSendTarget & { type: MessengerAttachmentType; url: string },
): Promise<string> {
  return sendMessage(target, {
    attachment: { type: target.type, payload: { url: target.url, is_reusable: false } },
  })
}

/** Messenger caps: button template text 640 chars, 3 buttons; quick
 *  replies 13; button and quick-reply titles 20 chars. */
export const MESSENGER_BUTTON_TEXT_LIMIT = 640
export const MESSENGER_MAX_BUTTONS = 3
export const MESSENGER_MAX_QUICK_REPLIES = 13
export const MESSENGER_TITLE_LIMIT = 20

export interface MessengerChoice {
  /** Comes back as the postback / quick-reply payload when tapped. */
  id: string
  title: string
}

function clip(text: string, limit: number): string {
  const t = text.trim()
  return t.length <= limit ? t : `${t.slice(0, limit - 1).trimEnd()}…`
}

/**
 * Reply buttons. Up to 3 choices with short text go out as a button
 * template (buttons stay visible in the chat); otherwise as quick replies,
 * which allow up to 13 choices and 2000 characters of text.
 */
export async function sendMessengerChoices(
  target: MessengerSendTarget & { text: string; choices: MessengerChoice[] },
): Promise<string> {
  const text = target.text.trim()
  const choices = target.choices.filter((c) => c.id && c.title.trim())
  if (!text) throw new MessengerApiError('Message text is empty', 400, null, null)
  if (choices.length === 0) throw new MessengerApiError('No choices to send', 400, null, null)
  if (choices.length > MESSENGER_MAX_QUICK_REPLIES) {
    throw new MessengerApiError(
      `Messenger allows at most ${MESSENGER_MAX_QUICK_REPLIES} choices`,
      400,
      null,
      null,
    )
  }

  if (choices.length <= MESSENGER_MAX_BUTTONS && text.length <= MESSENGER_BUTTON_TEXT_LIMIT) {
    return sendMessage(target, {
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text,
          buttons: choices.map((c) => ({
            type: 'postback',
            title: clip(c.title, MESSENGER_TITLE_LIMIT),
            payload: c.id,
          })),
        },
      },
    })
  }

  // Long text: everything but the last chunk goes first as plain text.
  const parts = splitMessengerText(text)
  for (const part of parts.slice(0, -1)) await sendMessage(target, { text: part })
  return sendMessage(target, {
    text: parts[parts.length - 1],
    quick_replies: choices.map((c) => ({
      content_type: 'text',
      title: clip(c.title, MESSENGER_TITLE_LIMIT),
      payload: c.id,
    })),
  })
}

/** "typing…" / "seen" indicator. Best-effort: never throws. */
export async function sendMessengerSenderAction(args: {
  pageAccessToken: string
  psid: string
  action: 'typing_on' | 'typing_off' | 'mark_seen'
}): Promise<void> {
  try {
    await graphFetch('/me/messages', args.pageAccessToken, {
      method: 'POST',
      body: { recipient: { id: args.psid }, sender_action: args.action },
    })
  } catch (err) {
    console.warn(
      '[messenger] sender action failed:',
      err instanceof Error ? err.message : err,
    )
  }
}

/** The Page a Page access token belongs to. Throws if the token is bad. */
export async function getMessengerPage(
  pageAccessToken: string,
): Promise<{ id: string; name: string | null }> {
  const data = await graphFetch<{ id?: string; name?: string }>(
    '/me?fields=id,name',
    pageAccessToken,
  )
  if (!data?.id) throw new MessengerApiError('Could not read the Facebook Page', 400, null, null)
  return { id: data.id, name: data.name ?? null }
}

/** Subscribe the Page to this app's webhook for incoming messages. */
export async function subscribeMessengerPage(
  pageId: string,
  pageAccessToken: string,
): Promise<void> {
  // Deliveries and reads drive the ✓✓ ticks on messages we send.
  const fields = 'messages,messaging_postbacks,message_deliveries,message_reads'
  await graphFetch(
    `/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=${fields}`,
    pageAccessToken,
    { method: 'POST' },
  )
}

/** Best-effort sender name. Needs Meta's profile permission; null on failure. */
export async function getMessengerUserName(
  psid: string,
  pageAccessToken: string,
): Promise<string | null> {
  try {
    const data = await graphFetch<{ first_name?: string; last_name?: string; name?: string }>(
      `/${encodeURIComponent(psid)}?fields=first_name,last_name,name`,
      pageAccessToken,
    )
    const full = data.name || [data.first_name, data.last_name].filter(Boolean).join(' ')
    return full.trim() || null
  } catch {
    return null
  }
}

/**
 * Text with one button that opens a web page (button template with a
 * web_url button). Long text goes first as plain messages.
 */
export async function sendMessengerLinkButton(
  target: MessengerSendTarget & { text: string; title: string; url: string },
): Promise<string> {
  const text = target.text.trim()
  if (!text) throw new MessengerApiError('Message text is empty', 400, null, null)
  if (!/^https:\/\//i.test(target.url)) throw new MessengerApiError('The button link must start with https://', 400, null, null)
  let last = text
  if (text.length > MESSENGER_BUTTON_TEXT_LIMIT) {
    const parts = splitMessengerText(text, MESSENGER_BUTTON_TEXT_LIMIT)
    for (const part of parts.slice(0, -1)) await sendMessage(target, { text: part })
    last = parts[parts.length - 1]
  }
  return sendMessage(target, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: last,
        buttons: [{ type: 'web_url', url: target.url, title: clip(target.title, MESSENGER_TITLE_LIMIT) }],
      },
    },
  })
}
