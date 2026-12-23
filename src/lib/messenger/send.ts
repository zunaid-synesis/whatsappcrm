import type { SupabaseClient } from '@supabase/supabase-js'
import type { MessengerSendTarget } from './api'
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
  }
}

/** Error for message kinds Messenger phase 1 doesn't support. */
export function messengerUnsupported(kind: string): Error {
  return new Error(`${kind} messages can't be sent on Messenger yet`)
}
