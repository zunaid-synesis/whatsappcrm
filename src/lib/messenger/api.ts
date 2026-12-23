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

async function sendMessage(target: MessengerSendTarget, message: unknown): Promise<string> {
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
  const fields = 'messages,messaging_postbacks'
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
