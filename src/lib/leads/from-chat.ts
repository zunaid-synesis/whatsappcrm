import type { SupabaseClient } from '@supabase/supabase-js'
import { createLead } from './server'

const CHANNEL_LABEL: Record<string, string> = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram' }

/**
 * A new chat becomes a lead (first stage, source "chat") when the
 * workspace has "Add every new chat as a lead" on. Skipped when the
 * person already has a lead. With round-robin on, the lead gets the next
 * person in the rotation, and an unassigned chat is assigned to them too.
 * Never throws: a failure here must not hold up the inbound message.
 */
export async function leadFromNewChat(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; conversationId: string; channel: string; actingUserId: string },
): Promise<void> {
  try {
    const { data: account } = await db.from('accounts').select('leads_from_chats').eq('id', args.accountId).maybeSingle()
    if (!account?.leads_from_chats) return

    const { data: existing } = await db
      .from('leads')
      .select('id')
      .eq('account_id', args.accountId)
      .eq('contact_id', args.contactId)
      .limit(1)
    if (existing?.length) return

    const { data: contact } = await db
      .from('contacts')
      .select('name, phone, email, company')
      .eq('id', args.contactId)
      .eq('account_id', args.accountId)
      .maybeSingle()
    if (!contact) return

    const result = await createLead(db, {
      accountId: args.accountId,
      userId: null,
      actingUserId: args.actingUserId,
      contactId: args.contactId,
      input: {
        name: (contact.name as string | null) || null,
        phone: (contact.phone as string | null) || null,
        email: (contact.email as string | null) || null,
        company: (contact.company as string | null) || null,
        value: null,
        currency: null,
        follow_up_at: null,
        answers: {},
      },
      source: 'chat',
      sourceDetail: CHANNEL_LABEL[args.channel] ?? args.channel,
      onDuplicate: 'skip',
    })
    if (result.status !== 'created') return

    const ownerId = result.lead.owner_id
    if (ownerId) {
      await db
        .from('conversations')
        .update({ assigned_agent_id: ownerId })
        .eq('id', args.conversationId)
        .eq('account_id', args.accountId)
        .is('assigned_agent_id', null)
    }
  } catch (err) {
    console.warn('[leads] lead from chat failed:', (err as Error).message)
  }
}
