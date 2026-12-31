import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { isUniqueViolation } from '@/lib/contacts/dedupe'
import { reopenClosedConversation } from '@/lib/conversations/reopen'
import { claimFirstInboundMessage } from '@/lib/conversations/first-inbound'
import { leadFromNewChat } from '@/lib/leads/from-chat'
import { dispatchInboundToAiReply } from '@/lib/ai/auto-reply'
import { dispatchInboundToFlows } from '@/lib/flows/engine'
import { resumeAwaitingReply, runAutomationsForTrigger } from '@/lib/automations/engine'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { notifyInboundMessage } from '@/lib/push/send'
import type { ContentType } from '@/types'
import { getMessengerUserName } from './api'
import { findMessengerConfigByPage, type MessengerConfigRow } from './config'
import { previewText, type MessengerInboundEvent } from './events'
import { mirrorMessengerMedia } from './mirror'
import { checkChatMessage, checkRecord } from '@/lib/duplicates/server'
import { chatValueJudge } from '@/lib/duplicates/ai'
import { captureChatDetails } from '@/lib/leads/chat-details'

// Messenger messages land in the shared inbox and go through the same
// pipeline as WhatsApp: flows first, then a parked automation waiting for
// a reply, then automation triggers, then the AI agent. The engines' send
// steps detect the Messenger conversation and deliver through the Page.

interface ContactRow {
  id: string
  name: string | null
}

async function findContactByPsid(
  db: SupabaseClient,
  accountId: string,
  psid: string,
): Promise<ContactRow | null> {
  const { data } = await db
    .from('contacts')
    .select('id, name')
    .eq('account_id', accountId)
    .eq('messenger_psid', psid)
    .maybeSingle()
  return (data as ContactRow | null) ?? null
}

/** Name given to a Messenger contact until Facebook shares the real one. */
export const MESSENGER_PLACEHOLDER_NAME = 'Messenger user'

/** True while the contact still has no real name. */
export function needsMessengerName(name: string | null | undefined): boolean {
  const n = name?.trim()
  return !n || n === MESSENGER_PLACEHOLDER_NAME
}

/**
 * Facebook can refuse the profile lookup when the contact is created
 * (missing permission at the time, a timeout, a brand-new conversation),
 * and a contact stuck as "Messenger user" never got a second try. So each
 * new message retries while the name is still missing. The write is
 * conditional on the name still being missing, so a name an agent typed
 * in meanwhile is never overwritten.
 */
async function backfillMessengerName(
  db: SupabaseClient,
  config: MessengerConfigRow,
  contact: ContactRow,
  psid: string,
): Promise<void> {
  if (!needsMessengerName(contact.name)) return
  let name: string | null = null
  try {
    name = await getMessengerUserName(psid, decrypt(config.page_access_token))
  } catch {
    return
  }
  if (!name) return
  const { data, error } = await db
    .from('contacts')
    .update({ name })
    .eq('id', contact.id)
    .eq('account_id', config.account_id)
    .or(`name.is.null,name.eq."",name.eq."${MESSENGER_PLACEHOLDER_NAME}"`)
    .select('id')
  if (error) {
    console.warn('[messenger] name backfill failed:', error.message)
    return
  }
  if (data && data.length > 0) contact.name = name
}

async function findOrCreateMessengerContact(
  db: SupabaseClient,
  config: MessengerConfigRow,
  psid: string,
): Promise<{ contact: ContactRow; created: boolean } | null> {
  const existing = await findContactByPsid(db, config.account_id, psid)
  if (existing) return { contact: existing, created: false }

  let name: string | null = null
  try {
    name = await getMessengerUserName(psid, decrypt(config.page_access_token))
  } catch {
    name = null
  }

  const { data, error } = await db
    .from('contacts')
    .insert({
      account_id: config.account_id,
      user_id: config.user_id,
      // Messenger gives no phone number; '' is ignored by the phone
      // unique index (migration 022) and the PSID index keeps it unique.
      phone: '',
      name: name ?? MESSENGER_PLACEHOLDER_NAME,
      messenger_psid: psid,
    })
    .select('id, name')
    .single()

  if (error) {
    if (isUniqueViolation(error)) {
      const raced = await findContactByPsid(db, config.account_id, psid)
      if (raced) return { contact: raced, created: false }
    }
    console.error('[messenger] contact create failed:', error.message)
    return null
  }
  return { contact: data as ContactRow, created: true }
}

async function findOrCreateMessengerConversation(
  db: SupabaseClient,
  config: MessengerConfigRow,
  contactId: string,
): Promise<{ conversation: Record<string, unknown> & { id: string }; created: boolean } | null> {
  const find = async () => {
    const { data } = await db
      .from('conversations')
      .select('*')
      .eq('account_id', config.account_id)
      .eq('contact_id', contactId)
      .eq('channel', 'messenger')
      .order('created_at', { ascending: true })
      .limit(1)
    return data && data.length > 0 ? data[0] : null
  }
  const existing = await find()
  if (existing) return { conversation: existing, created: false }

  const { data, error } = await db
    .from('conversations')
    .insert({
      account_id: config.account_id,
      user_id: config.user_id,
      contact_id: contactId,
      channel: 'messenger',
    })
    .select()
    .single()
  if (error) {
    if (isUniqueViolation(error)) {
      const raced = await find()
      if (raced) return { conversation: raced, created: false }
    }
    console.error('[messenger] conversation create failed:', error.message)
    return null
  }
  return { conversation: data, created: true }
}

/** Copy each newly stored attachment into our bucket. Best effort. */
async function mirrorInboundAttachments(
  db: SupabaseClient,
  accountId: string,
  event: MessengerInboundEvent,
  inserted: { id: string; message_id: string }[],
): Promise<void> {
  for (const row of inserted) {
    const item = event.items.find((i) => i.messageId === row.message_id)
    if (!item?.mediaUrl) continue
    const durable = await mirrorMessengerMedia({
      storage: db.storage as never,
      accountId,
      messageId: item.messageId,
      url: item.mediaUrl,
      sentAt: event.sentAt,
    })
    if (!durable) continue
    const { error } = await db.from('messages').update({ media_url: durable }).eq('id', row.id)
    if (error) console.warn('[messenger] media url update failed:', error.message)
  }
}

/**
 * Store one inbound Messenger event and hand it to the AI agent.
 * Never throws: a failure is logged and the event dropped.
 */
export async function processMessengerEvent(
  db: SupabaseClient,
  event: MessengerInboundEvent,
): Promise<void> {
  try {
    const config = await findMessengerConfigByPage(db, event.pageId)
    if (!config) {
      console.warn('[messenger] event for an unconnected Page skipped:', event.pageId)
      return
    }
    const accountId = config.account_id

    const contactOutcome = await findOrCreateMessengerContact(db, config, event.psid)
    if (!contactOutcome) return
    const contactId = contactOutcome.contact.id
    if (!contactOutcome.created) {
      await backfillMessengerName(db, config, contactOutcome.contact, event.psid)
    }

    const convOutcome = await findOrCreateMessengerConversation(db, config, contactId)
    if (!convOutcome) return
    const conversation = convOutcome.conversation

    if (convOutcome.created) {
      await dispatchWebhookEvent(db, accountId, 'conversation.created', {
        conversation_id: conversation.id,
        contact_id: contactId,
        channel: 'messenger',
      })
    }

    // Idempotent insert (Meta retries deliveries with the same mid): the
    // (conversation_id, message_id) unique index from migration 037 turns
    // a replay into a no-op, and an empty result means "already stored".
    const { data: inserted, error: insertErr } = await db
      .from('messages')
      .upsert(
        event.items.map((item, i) => ({
          conversation_id: conversation.id,
          sender_type: 'customer',
          // A tap on a button / quick reply is stored like a WhatsApp
          // interactive reply so the inbox shows it as one.
          content_type:
            event.replyId && item.messageId === event.mid
              ? 'interactive'
              : item.contentType === 'location'
                ? 'text'
                : item.contentType,
          interactive_reply_id:
            event.replyId && item.messageId === event.mid ? event.replyId : null,
          content_text: item.text,
          media_url: item.mediaUrl,
          message_id: item.messageId,
          status: 'delivered',
          // The AI's "newer message?" check looks at the latest customer
          // row, so the text row (id = mid) must sort last; attachments
          // of the same message are stamped a few ms earlier.
          created_at:
            item.messageId === event.mid
              ? event.sentAt
              : new Date(Date.parse(event.sentAt) - (event.items.length - i)).toISOString(),
        })),
        { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
      )
      .select('id, message_id')
    if (insertErr) {
      console.error('[messenger] message insert failed:', insertErr.message)
      return
    }
    if (!inserted || inserted.length === 0) return // replayed delivery

    const isFirstInboundMessage = await claimFirstInboundMessage(
      db,
      conversation as { id: string; first_inbound_at?: string | null },
      event.sentAt,
    )

    const { error: bumpErr } = await db.rpc('bump_conversation_on_inbound', {
      p_conversation_id: conversation.id,
      p_last_message_text: previewText(event.items[event.items.length - 1]),
    })
    if (bumpErr) console.error('[messenger] conversation bump failed:', bumpErr.message)

    await reopenClosedConversation(db, conversation as { id: string; status?: string | null })

    // A new chat becomes a lead when that setting is on. Never throws.
    if (isFirstInboundMessage) {
      await leadFromNewChat(db, {
        accountId,
        contactId,
        conversationId: conversation.id,
        channel: (conversation as { channel?: string | null }).channel ?? 'messenger',
        actingUserId: config.user_id,
      })
      await checkRecord(db, accountId, 'contact', contactId)
    }
    // A phone or email typed in Messenger may belong to another record.
    for (const item of event.items) {
      if (item.contentType === 'text' && item.text) {
        await checkChatMessage(db, { accountId, contactId, text: item.text }, chatValueJudge(db, accountId))
        // Then saved on the contact and leads (empty fields only). After the
        // duplicate check, which skips details that are already the contact's own.
        await captureChatDetails(db, { accountId, contactId, text: item.text }, chatValueJudge(db, accountId))
      }
    }

    // Push notification to the team's devices (Sprint 5). Never throws.
    const lastItem = event.items[event.items.length - 1]
    await notifyInboundMessage({
      accountId,
      conversationId: conversation.id,
      channel: 'messenger',
      contentType: (lastItem.contentType === 'location' ? 'text' : lastItem.contentType) as ContentType,
      text: lastItem.text ?? event.replyText ?? null,
      db,
    })

    // Same order and rules as the WhatsApp webhook: a flow that consumes
    // the message (advanced or started a run) wins; otherwise an
    // automation parked on "wait for reply" takes it; content triggers
    // and the AI only run when neither did. Every call here never throws.
    const flowResult = await dispatchInboundToFlows({
      accountId,
      userId: config.user_id,
      contactId,
      conversationId: conversation.id,
      message: event.replyId
        ? {
            kind: 'interactive_reply',
            reply_id: event.replyId,
            reply_title: event.replyText,
            meta_message_id: event.mid,
          }
        : { kind: 'text', text: event.replyText, meta_message_id: event.mid },
      isFirstInboundMessage,
    })

    const automationContext = {
      message_text: event.replyText,
      conversation_id: conversation.id,
      interactive_reply_id: event.replyId ?? undefined,
    }
    const automationConsumed = flowResult.consumed
      ? false
      : await resumeAwaitingReply({ accountId, contactId, context: automationContext })
    const contentConsumed = flowResult.consumed || automationConsumed

    const triggers: (
      | 'new_contact_created'
      | 'first_inbound_message'
      | 'new_message_received'
      | 'keyword_match'
      | 'interactive_reply'
    )[] = []
    if (isFirstInboundMessage) triggers.push('first_inbound_message')
    if (contactOutcome.created) triggers.push('new_contact_created')
    if (!contentConsumed) {
      triggers.push('new_message_received', 'keyword_match')
      if (event.replyId) triggers.push('interactive_reply')
    }
    for (const triggerType of triggers) {
      await runAutomationsForTrigger({
        accountId,
        triggerType,
        contactId,
        context: automationContext,
      }).catch((err) => console.error('[messenger] automations dispatch failed:', err))
    }

    if (!contentConsumed && !event.replyId && event.replyText.trim()) {
      await dispatchInboundToAiReply({
        accountId,
        conversationId: conversation.id,
        contactId,
        configOwnerUserId: config.user_id,
        inboundMessageId: event.mid,
      })
    }

    await dispatchWebhookEvent(db, accountId, 'message.received', {
      conversation_id: conversation.id,
      contact_id: contactId,
      channel: 'messenger',
      messenger_message_id: event.mid,
      content_type: event.items[0].contentType,
      text: event.replyText || null,
    })

    // Last, so it never delays the replies above: copy attachments off
    // Facebook's CDN (its links expire) and point the rows at our copy.
    await mirrorInboundAttachments(
      db,
      accountId,
      event,
      (inserted as { id: string; message_id: string }[]) ?? [],
    )
  } catch (err) {
    console.error('[messenger] processing failed:', err)
  }
}
