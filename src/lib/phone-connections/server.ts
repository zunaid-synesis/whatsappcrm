// Softphone connection per person — database side.
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { can, type PermissionContext } from '@/lib/auth/permissions-server'
import { accountCountry } from '@/lib/phone/account-country'
import { findExistingContact } from '@/lib/contacts/dedupe'
import { leadForContact } from '@/lib/calls/server'
import {
  CONNECTION_COLUMNS,
  callPatchFromEvent,
  keyHint,
  statusOf,
  type ConnectionInput,
  type ConnectionRow,
  type ConnectionStatus,
  type PhoneEvent,
} from './core'

export class ConnectionError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

export async function loadConnection(db: SupabaseClient, accountId: string, userId: string): Promise<ConnectionRow | null> {
  const { data } = await db.from('phone_connections').select(CONNECTION_COLUMNS).eq('account_id', accountId).eq('user_id', userId).maybeSingle()
  return (data as ConnectionRow | null) ?? null
}

export async function selfSetupAllowed(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('account_calling').select('self_setup').eq('account_id', accountId).maybeSingle()
  return data?.self_setup !== false
}

/**
 * May `ctx` change `targetUserId`'s connection? Your own: when the workspace
 * lets people set up their own, or with phone.manage_others. Someone else's:
 * phone.manage_others, and only owners and admins may touch an owner's.
 */
export async function assertCanManage(db: SupabaseClient, ctx: PermissionContext, targetUserId: string): Promise<void> {
  const { data: target } = await db.from('profiles').select('user_id, account_role').eq('account_id', ctx.accountId).eq('user_id', targetUserId).maybeSingle()
  if (!target) throw new ConnectionError('Not a member of this workspace.', 404)
  const manager = can(ctx, 'phone.manage_others')
  if (targetUserId === ctx.userId) {
    if (manager || (await selfSetupAllowed(db, ctx.accountId))) return
    throw new ConnectionError('Your team lead sets up your softphone connection.', 403)
  }
  if (!manager) throw new ConnectionError("You can't change other people's softphone settings.", 403)
  if (target.account_role === 'owner' && ctx.role !== 'owner' && ctx.role !== 'admin') {
    throw new ConnectionError("Only owners and admins can change the owner's softphone settings.", 403)
  }
}

export async function saveConnection(
  db: SupabaseClient,
  accountId: string,
  targetUserId: string,
  actorId: string,
  input: ConnectionInput,
): Promise<ConnectionStatus> {
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { updated_at: now, updated_by: actorId }
  if (input.provider !== undefined) patch.provider = input.provider
  if (input.external_user_id !== undefined) patch.external_user_id = input.external_user_id
  if (input.enabled !== undefined) patch.enabled = input.enabled
  if (input.api_key !== undefined) {
    patch.api_key_enc = input.api_key === null ? null : encrypt(input.api_key)
    patch.api_key_hint = input.api_key === null ? null : keyHint(input.api_key)
  }
  if (input.api_secret !== undefined) patch.api_secret_enc = input.api_secret === null ? null : encrypt(input.api_secret)

  const { data, error } = await db
    .from('phone_connections')
    .upsert({ account_id: accountId, user_id: targetUserId, ...patch }, { onConflict: 'account_id,user_id' })
    .select(CONNECTION_COLUMNS)
    .single()
  if (error) {
    if (error.code === '23505') throw new ConnectionError('Another person already uses that user id / extension.', 409)
    throw error
  }
  // The existing click-to-call request sends profiles.phone_extension: keep it in step.
  if (input.external_user_id !== undefined) {
    await db.from('profiles').update({ phone_extension: input.external_user_id }).eq('account_id', accountId).eq('user_id', targetUserId)
  }
  return statusOf(targetUserId, data as ConnectionRow)
}

export async function removeConnection(db: SupabaseClient, accountId: string, targetUserId: string): Promise<void> {
  const { error } = await db.from('phone_connections').delete().eq('account_id', accountId).eq('user_id', targetUserId)
  if (error) throw error
  await db.from('profiles').update({ phone_extension: null }).eq('account_id', accountId).eq('user_id', targetUserId)
}

/** Every member with their connection status (for people who manage others). */
export async function listConnections(db: SupabaseClient, accountId: string): Promise<(ConnectionStatus & { full_name: string | null; role: string })[]> {
  const [{ data: people }, { data: rows }] = await Promise.all([
    db.from('profiles').select('user_id, full_name, account_role, created_at').eq('account_id', accountId).order('created_at'),
    db.from('phone_connections').select(CONNECTION_COLUMNS).eq('account_id', accountId),
  ])
  const by = new Map(((rows ?? []) as ConnectionRow[]).map((r) => [r.user_id, r]))
  return (people ?? [])
    .filter((p) => p.user_id)
    .map((p) => ({ ...statusOf(p.user_id as string, by.get(p.user_id as string) ?? null), full_name: (p.full_name as string | null) ?? null, role: String(p.account_role) }))
}

/** The caller's own credentials for a call request to the phone system, decrypted. */
export async function credentialsFor(
  db: SupabaseClient,
  accountId: string,
  userId: string,
): Promise<{ provider: string | null; user_id: string | null; api_key: string | null; api_secret: string | null } | null> {
  const row = await loadConnection(db, accountId, userId)
  if (!row || !row.enabled) return null
  const open = (v: string | null) => {
    if (!v) return null
    try {
      return decrypt(v)
    } catch {
      return null
    }
  }
  return { provider: row.provider, user_id: row.external_user_id, api_key: open(row.api_key_enc), api_secret: open(row.api_secret_enc) }
}

/**
 * A call event from the phone system: update the call it is about (the CRM
 * call it names, else the one with this phone-system id) or record a new
 * one for the agent whose connection it came from.
 */
export async function applyPhoneEvent(db: SupabaseClient, accountId: string, e: PhoneEvent): Promise<{ call_id: string; created: boolean }> {
  const { data: conn } = e.agent
    ? await db.from('phone_connections').select('id, user_id').eq('account_id', accountId).ilike('external_user_id', e.agent.replace(/[\\%_]/g, '\\$&')).maybeSingle()
    : { data: null }
  if (e.agent && !conn) throw new ConnectionError(`No one in this workspace has the phone user id "${e.agent}". Set it in Settings → Calling.`, 404)

  const patch = callPatchFromEvent(e)
  if (conn) patch.phone_connection_id = conn.id
  const now = new Date().toISOString()
  if (conn) await db.from('phone_connections').update({ last_event_at: now }).eq('id', conn.id)

  // 1) The CRM call it names (started with Call in the CRM).
  type Existing = { id: string; user_id: string | null }
  let existing = null as Existing | null
  if (e.crm_call_id) {
    const { data } = await db.from('calls').select('id, user_id').eq('id', e.crm_call_id).eq('account_id', accountId).maybeSingle()
    existing = (data as Existing | null) ?? null
  }
  // 2) An earlier event for the same call.
  if (!existing) {
    const { data } = await db.from('calls').select('id, user_id').eq('account_id', accountId).eq('external_call_id', e.call_id).maybeSingle()
    existing = (data as Existing | null) ?? null
  }
  if (existing) {
    // The call stays with the agent it belongs to.
    if (conn && existing.user_id && existing.user_id !== conn.user_id) delete patch.phone_connection_id
    const { error } = await db.from('calls').update(patch).eq('id', existing.id)
    if (error) throw error
    return { call_id: existing.id, created: false }
  }
  if (!conn) throw new ConnectionError('Unknown crm_call_id; send agent too.', 404)

  // 3) A call made or taken outside the CRM: tie it to the contact and lead by number.
  let contactId: string | null = null
  let leadId: string | null = null
  if (e.number) {
    const contact = await findExistingContact(db, accountId, e.number, await accountCountry(db, accountId))
    contactId = (contact?.id as string | undefined) ?? null
    if (contactId) leadId = await leadForContact(db, accountId, contactId)
  }
  const { data: created, error } = await db
    .from('calls')
    .insert({
      // Named by the CRM but not saved yet (the event beat the CRM): keep its id.
      ...(e.crm_call_id ? { id: e.crm_call_id } : {}),
      account_id: accountId,
      user_id: conn.user_id,
      contact_id: contactId,
      lead_id: leadId,
      method: 'integration',
      number: e.number,
      started_at: e.started_at ?? now,
      ...patch,
    })
    .select('id')
    .single()
  if (error) {
    // Two events for a new call at once: the other one made it.
    if (error.code === '23505') {
      const { data } = e.crm_call_id
        ? await db.from('calls').select('id').eq('account_id', accountId).eq('id', e.crm_call_id).maybeSingle()
        : await db.from('calls').select('id').eq('account_id', accountId).eq('external_call_id', e.call_id).maybeSingle()
      if (!data) throw error
      await db.from('calls').update(patch).eq('id', data.id)
      return { call_id: data.id as string, created: false }
    }
    throw error
  }
  return { call_id: created.id as string, created: true }
}
