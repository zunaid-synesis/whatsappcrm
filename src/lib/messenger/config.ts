import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'

export interface MessengerConfigRow {
  id: string
  account_id: string
  user_id: string
  page_id: string
  page_name: string | null
  page_access_token: string
  verify_token: string
  status: 'connected' | 'disconnected'
}

export interface MessengerCredentials {
  pageId: string
  pageAccessToken: string
}

/** The account's connected Page with its token decrypted. Throws if none. */
export async function loadMessengerCredentials(
  db: SupabaseClient,
  accountId: string,
): Promise<MessengerCredentials> {
  const { data, error } = await db
    .from('messenger_config')
    .select('page_id, page_access_token, status')
    .eq('account_id', accountId)
    .maybeSingle()
  if (error || !data || data.status !== 'connected') {
    throw new Error('Facebook Messenger is not connected for this account')
  }
  return { pageId: data.page_id, pageAccessToken: decrypt(data.page_access_token) }
}

/** The config row for a Page id (webhook routing). Null when unknown. */
export async function findMessengerConfigByPage(
  db: SupabaseClient,
  pageId: string,
): Promise<MessengerConfigRow | null> {
  const { data, error } = await db
    .from('messenger_config')
    .select('*')
    .eq('page_id', pageId)
    .eq('status', 'connected')
    .maybeSingle()
  if (error) {
    console.error('[messenger] config lookup failed:', error.message)
    return null
  }
  return (data as MessengerConfigRow | null) ?? null
}

/** When the customer last wrote in a conversation (for the 24h window). */
export async function lastCustomerMessageAt(
  db: SupabaseClient,
  conversationId: string,
): Promise<string | null> {
  const { data } = await db
    .from('messages')
    .select('created_at')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  return (data && data[0]?.created_at) ?? null
}
