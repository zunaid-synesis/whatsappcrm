import type { SupabaseClient } from '@supabase/supabase-js'
import { isUniqueViolation } from '@/lib/contacts/dedupe'

export interface ContactFields {
  phone: string | null
  email: string | null
  company: string | null
}

/**
 * What to copy from a lead onto the chat's contact: only fields the
 * contact doesn't have yet (never overwrite what's there).
 */
export function contactFill(contact: ContactFields, lead: ContactFields): Partial<ContactFields> {
  const out: Partial<ContactFields> = {}
  const empty = (v: string | null | undefined) => !v || !v.trim()
  if (empty(contact.phone) && !empty(lead.phone)) out.phone = lead.phone!.trim()
  if (empty(contact.email) && !empty(lead.email)) out.email = lead.email!.trim()
  if (empty(contact.company) && !empty(lead.company)) out.company = lead.company!.trim()
  return out
}

/** The contact, if it belongs to this workspace. */
export async function loadAccountContact(db: SupabaseClient, accountId: string, contactId: string) {
  const { data } = await db.from('contacts').select('id, name, phone, email, company').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  return (data as { id: string; name: string | null; phone: string | null; email: string | null; company: string | null } | null) ?? null
}

/**
 * Fill the chat contact's empty phone / email / company from the lead,
 * so the next chat or form from this person is matched. A phone that
 * another contact already has is skipped (that's the "number typed in
 * the wrong place" case; the lead link covers it).
 */
export async function fillContactFromLead(db: SupabaseClient, contact: ContactFields & { id: string }, lead: ContactFields): Promise<void> {
  const fill = contactFill(contact, lead)
  if (!Object.keys(fill).length) return
  const { error } = await db.from('contacts').update(fill).eq('id', contact.id)
  if (error && isUniqueViolation(error) && fill.phone) {
    const { phone: _skip, ...rest } = fill
    void _skip
    if (Object.keys(rest).length) await db.from('contacts').update(rest).eq('id', contact.id)
  } else if (error) {
    console.warn('[leads] contact fill failed:', error.message)
  }
}
