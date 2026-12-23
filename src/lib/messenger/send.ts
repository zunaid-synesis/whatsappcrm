import type { SupabaseClient } from '@supabase/supabase-js'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import { MESSENGER_TITLE_LIMIT, type MessengerChoice, type MessengerSendTarget } from './api'
import { lastCustomerMessageAt, loadMessengerCredentials } from './config'

export type ConversationChannel = 'whatsapp' | 'messenger'

/** The channel a conversation belongs to (defaults to WhatsApp). */
export async function conversationChannel(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
): Promise<ConversationChannel> {
  const { data } = await db
    .from('conversations')
    .select('channel')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle()
  return data?.channel === 'messenger' ? 'messenger' : 'whatsapp'
}

/**
 * Everything needed to send to a Messenger contact: decrypted Page token,
 * the contact's PSID and the 24h-window timestamp. Throws with a readable
 * message when the contact has no PSID or the Page isn't connected.
 */
export async function resolveMessengerTarget(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; contactId: string },
  opts: { automated?: boolean } = {},
): Promise<MessengerSendTarget> {
  const { data: contact, error } = await db
    .from('contacts')
    .select('messenger_psid')
    .eq('id', args.contactId)
    .eq('account_id', args.accountId)
    .maybeSingle()
  if (error || !contact) throw new Error('Contact not found')
  if (!contact.messenger_psid) {
    throw new Error('This contact has no Messenger ID, so a Messenger reply cannot be sent')
  }
  const { pageAccessToken } = await loadMessengerCredentials(db, args.accountId)
  return {
    pageAccessToken,
    psid: contact.messenger_psid,
    lastCustomerMessageAt: await lastCustomerMessageAt(db, args.conversationId),
    automated: opts.automated ?? false,
  }
}

/** Error for message kinds Messenger doesn't support. */
export function messengerUnsupported(kind: string): Error {
  return new Error(`${kind} messages can't be sent on Messenger yet`)
}

/**
 * A WhatsApp-style buttons / list payload as Messenger text + choices.
 * Header and footer join the body. A list's rows become choices; when a
 * row has a description or a title too long for Messenger's 20-character
 * buttons, the full options are written out in the text as well so
 * nothing the author wrote is lost.
 */
export function interactiveToMessengerChoices(payload: InteractiveMessagePayload): {
  text: string
  choices: MessengerChoice[]
} {
  const choices: MessengerChoice[] =
    payload.kind === 'buttons'
      ? payload.buttons.map((b) => ({ id: b.id, title: b.title }))
      : payload.sections.flatMap((s) => s.rows.map((r) => ({ id: r.id, title: r.title })))

  const parts = [payload.header, payload.body]
  if (payload.kind === 'list') {
    const rows = payload.sections.flatMap((s) => s.rows)
    const needsDetail = rows.some(
      (r) => r.description?.trim() || r.title.trim().length > MESSENGER_TITLE_LIMIT,
    )
    if (needsDetail) {
      parts.push(
        rows
          .map((r) => `• ${r.title.trim()}${r.description?.trim() ? ` — ${r.description.trim()}` : ''}`)
          .join('\n'),
      )
    }
  }
  parts.push(payload.footer)
  const text = parts
    .map((p) => p?.trim())
    .filter(Boolean)
    .join('\n\n')
  return { text, choices }
}
