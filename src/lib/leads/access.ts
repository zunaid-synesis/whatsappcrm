import type { SupabaseClient } from '@supabase/supabase-js'
import { hasMinRole, type AccountRole } from '@/lib/auth/roles'

/** Is `userId` a member of the account (to be a lead owner)? */
export async function isMember(db: SupabaseClient, accountId: string, userId: string): Promise<boolean> {
  const { data } = await db.from('profiles').select('user_id').eq('account_id', accountId).eq('user_id', userId).maybeSingle()
  return !!data
}

/**
 * Who may set a lead's owner to `ownerId`: anyone agent+ may claim for
 * themselves or release their own lead; admins and members with the
 * leads.assign permission (team leads) may assign anyone.
 */
export function canSetOwner(role: AccountRole, me: string, currentOwner: string | null, ownerId: string | null, canAssign = false): boolean {
  if (hasMinRole(role, 'admin')) return true
  if (canAssign && hasMinRole(role, 'agent')) return true
  if (!hasMinRole(role, 'agent')) return false
  if (ownerId === me) return currentOwner === null || currentOwner === me
  if (ownerId === null) return currentOwner === me
  return false
}

/** Agents edit unclaimed leads and their own; admins and team leads (leads.assign) edit all. */
export function canEditLead(role: AccountRole, me: string, owner: string | null, canAssign = false): boolean {
  if (hasMinRole(role, 'admin')) return true
  if (canAssign && hasMinRole(role, 'agent')) return true
  return hasMinRole(role, 'agent') && (owner === null || owner === me)
}
