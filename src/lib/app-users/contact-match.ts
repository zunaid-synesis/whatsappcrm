/**
 * Finding the app user (a sign-up from Mixpanel or your database) behind
 * a WhatsApp chat or a lead. Server-only. Reads only: links are written
 * by the sync (linkAppUsers) and by captureChatDetails.
 *
 * Tried in order:
 *  1. linked: an app user already linked to the lead (or one of the chat's leads)
 *  2. phone:  the same number, in any spelling (WhatsApp number or second phone)
 *  3. email:  the same email
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { accountCountry } from '@/lib/phone/account-country'
import { emailKey, phoneLookupKeys, type CountryCode } from '@/lib/phone/normalize'

export type AppUserMatchMethod = 'linked' | 'phone' | 'email'
export interface AppUserMatch {
  id: string
  method: AppUserMatchMethod
}

/** Every stored spelling of these numbers: digits, with +, national forms. */
export function phoneSpellings(phones: (string | null | undefined)[], country: CountryCode | null): string[] {
  const out = new Set<string>()
  for (const p of phones) {
    for (const k of phoneLookupKeys(p, country)) {
      out.add(k)
      out.add(`+${k}`)
    }
  }
  return [...out]
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`)
}

async function byPeople(
  db: SupabaseClient,
  accountId: string,
  leadIds: string[],
  phones: (string | null | undefined)[],
  emails: (string | null | undefined)[],
): Promise<AppUserMatch | null> {
  // Newest activity first when several match.
  const pick = async (column: string, op: 'in' | 'ilike', value: string | string[]): Promise<string | null> => {
    const base = db.from('app_users').select('id').eq('account_id', accountId)
    const filtered = op === 'in' ? base.in(column, value as string[]) : base.ilike(column, value as string)
    const { data } = await filtered.order('last_seen_at', { ascending: false, nullsFirst: false }).limit(1)
    return ((data ?? [])[0]?.id as string | undefined) ?? null
  }

  if (leadIds.length) {
    const id = await pick('lead_id', 'in', leadIds)
    if (id) return { id, method: 'linked' }
  }
  const country = await accountCountry(db, accountId)
  const spellings = phoneSpellings(phones, country)
  if (spellings.length) {
    const id = await pick('phone', 'in', spellings)
    if (id) return { id, method: 'phone' }
  }
  for (const e of [...new Set(emails.map(emailKey).filter((x): x is string => !!x))]) {
    const id = await pick('email', 'ilike', escapeLike(e))
    if (id) return { id, method: 'email' }
  }
  return null
}

/** The app user behind a chat's contact (its leads, numbers and emails). */
export async function appUserForContact(db: SupabaseClient, accountId: string, contactId: string): Promise<AppUserMatch | null> {
  const [{ data: contact }, { data: leads }] = await Promise.all([
    db.from('contacts').select('phone, secondary_phone, email').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
    db.from('leads').select('id, phone, secondary_phone, email').eq('account_id', accountId).eq('contact_id', contactId).limit(20),
  ])
  if (!contact) return null
  const ls = (leads ?? []) as { id: string; phone: string | null; secondary_phone: string | null; email: string | null }[]
  return byPeople(
    db,
    accountId,
    ls.map((l) => l.id),
    [contact.phone, contact.secondary_phone, ...ls.flatMap((l) => [l.phone, l.secondary_phone])],
    [contact.email, ...ls.map((l) => l.email)],
  )
}

/** The app user behind a lead (and its chat's contact, when it has one). */
export async function appUserForLead(db: SupabaseClient, accountId: string, leadId: string): Promise<AppUserMatch | null> {
  const { data: lead } = await db
    .from('leads')
    .select('id, contact_id, phone, secondary_phone, email')
    .eq('id', leadId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!lead) return null
  const direct = await byPeople(db, accountId, [lead.id as string], [lead.phone, lead.secondary_phone], [lead.email])
  if (direct || !lead.contact_id) return direct
  return appUserForContact(db, accountId, lead.contact_id as string)
}
