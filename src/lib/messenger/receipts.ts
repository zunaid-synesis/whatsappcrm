import type { SupabaseClient } from '@supabase/supabase-js'
import { statusesAdvanceableTo } from '@/lib/whatsapp/message-status'
import { findMessengerConfigByPage } from './config'
import type { MessengerReceipt } from './events'

// Delivery / read ticks for messages we sent on Messenger. Messenger
// reports them per person with a watermark ("everything sent up to this
// time"), so the update covers every outbound message in that person's
// conversation up to the watermark, and only ever moves a status forward
// (sent → delivered → read), never back.

/** Our row time is stamped just after Meta accepts the send, a moment
 *  after Meta's own timestamp, so allow that much slack. */
const CLOCK_SLACK_MS = 2_000

/** Apply one receipt. Never throws; returns how many messages moved. */
export async function applyMessengerReceipt(
  db: SupabaseClient,
  receipt: MessengerReceipt,
): Promise<number> {
  try {
    const config = await findMessengerConfigByPage(db, receipt.pageId)
    if (!config) return 0

    const { data: contact } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', config.account_id)
      .eq('messenger_psid', receipt.psid)
      .maybeSingle()
    if (!contact) return 0

    const { data: conversations } = await db
      .from('conversations')
      .select('id')
      .eq('account_id', config.account_id)
      .eq('contact_id', contact.id)
      .eq('channel', 'messenger')
    const conversationIds = (conversations ?? []).map((c: { id: string }) => c.id)
    if (conversationIds.length === 0) return 0

    const upTo = new Date(Date.parse(receipt.watermark) + CLOCK_SLACK_MS).toISOString()
    const { data, error } = await db
      .from('messages')
      .update({ status: receipt.status })
      .in('conversation_id', conversationIds)
      .in('sender_type', ['agent', 'bot'])
      .in('status', statusesAdvanceableTo(receipt.status))
      .lte('created_at', upTo)
      .select('id')
    if (error) {
      console.error('[messenger] receipt update failed:', error.message)
      return 0
    }
    return data?.length ?? 0
  } catch (err) {
    console.error('[messenger] receipt failed:', err)
    return 0
  }
}
