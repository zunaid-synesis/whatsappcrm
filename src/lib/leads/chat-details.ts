/**
 * Emails and phone numbers a customer types in a chat, saved on their
 * contact and leads. Server-only. Never throws.
 *
 * - Only empty fields are filled: an email the team typed is never
 *   replaced. The WhatsApp number stays the chat's number; a number
 *   typed in the chat goes in "second phone".
 * - With AI set up (Settings → AI), the AI keeps only details the
 *   customer gives as their own (not a friend's, an example, or the
 *   business's number). Without AI, every email and number found is used.
 * - A new email can link the lead to a sign-up from Accounts created.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { accountCountry } from '@/lib/phone/account-country'
import { emailKey, phoneKey, type CountryCode } from '@/lib/phone/normalize'
import { extractChatValues } from '@/lib/duplicates/core'
import { logLeadEvent } from '@/lib/leads/server'

export type Judge = (text: string, values: string[]) => Promise<Set<string> | null>

export interface Found {
  email: string | null
  phone: string | null
}

export interface Saved {
  contactEmail: boolean
  contactPhone: boolean
  leadEmails: number
  leadPhones: number
  linkedSignup: boolean
}

const NOTHING: Saved = { contactEmail: false, contactPhone: false, leadEmails: 0, leadPhones: 0, linkedSignup: false }

/**
 * The first email and the first number in the text that are not the
 * person's own already (pure, apart from the optional AI judge).
 */
export async function findDetails(
  text: string,
  own: { phones: (string | null | undefined)[]; emails: (string | null | undefined)[] },
  country: CountryCode | null,
  judge?: Judge,
): Promise<Found> {
  if (!/[@\d০-৯]/.test(text)) return { email: null, phone: null }
  const v = extractChatValues(text, country)
  const ownPhones = new Set(own.phones.map((p) => (p ? phoneKey(p, country) : '')).filter(Boolean))
  const ownEmails = new Set(own.emails.map(emailKey).filter(Boolean))
  let phones = v.phones.map((p) => p.e164).filter((e) => !ownPhones.has(e.slice(1)))
  let emails = v.emails.filter((e) => !ownEmails.has(e))
  if (!phones.length && !emails.length) return { email: null, phone: null }
  if (judge) {
    const keep = await judge(text, [...phones, ...emails])
    if (keep) {
      phones = phones.filter((p) => keep.has(p))
      emails = emails.filter((e) => keep.has(e))
    }
  }
  return { email: emails[0] ?? null, phone: phones[0] ?? null }
}

interface ContactRow {
  id: string
  phone: string | null
  secondary_phone: string | null
  email: string | null
}
interface LeadRow {
  id: string
  phone: string | null
  secondary_phone: string | null
  email: string | null
}

/** Save what was found on the contact and its leads (empty fields only). */
async function save(db: SupabaseClient, accountId: string, contact: ContactRow, leads: LeadRow[], found: Found, country: CountryCode | null): Promise<Saved> {
  const out: Saved = { ...NOTHING }
  const cPatch: Record<string, string> = {}
  if (found.email && !contact.email) cPatch.email = found.email
  if (found.phone && !contact.secondary_phone && phoneKey(contact.phone, country) !== found.phone.slice(1)) cPatch.secondary_phone = found.phone
  if (Object.keys(cPatch).length) {
    const { error } = await db.from('contacts').update(cPatch).eq('id', contact.id).eq('account_id', accountId)
    if (!error) {
      out.contactEmail = !!cPatch.email
      out.contactPhone = !!cPatch.secondary_phone
    }
  }
  for (const l of leads) {
    const patch: Record<string, string> = {}
    if (found.email && !l.email) patch.email = found.email
    if (found.phone && !l.secondary_phone && phoneKey(l.phone, country) !== found.phone.slice(1)) patch.secondary_phone = found.phone
    if (!Object.keys(patch).length) continue
    const { error } = await db.from('leads').update(patch).eq('id', l.id).eq('account_id', accountId)
    if (error) continue
    if (patch.email) out.leadEmails++
    if (patch.secondary_phone) out.leadPhones++
    const bits = [patch.email && `email ${patch.email}`, patch.secondary_phone && `second phone ${patch.secondary_phone}`].filter(Boolean)
    await logLeadEvent(db, { leadId: l.id, accountId, userId: null, kind: 'edited', body: `Found in the chat and saved: ${bits.join(', ')}` })
  }
  // A sign-up with this email and no lead yet: link it to the chat's newest lead.
  if (found.email && leads.length) {
    const { data: users } = await db
      .from('app_users')
      .select('id')
      .eq('account_id', accountId)
      .is('lead_id', null)
      .ilike('email', found.email.replace(/[\\%_]/g, (c) => `\\${c}`))
      .limit(2)
    if (users?.length === 1) {
      const { error } = await db.from('app_users').update({ lead_id: leads[0].id, link_method: 'email' }).eq('id', users[0].id).is('lead_id', null)
      out.linkedSignup = !error
    }
  }
  return out
}

async function load(db: SupabaseClient, accountId: string, contactId: string): Promise<{ contact: ContactRow; leads: LeadRow[] } | null> {
  const [{ data: contact }, { data: leads }] = await Promise.all([
    db.from('contacts').select('id, phone, secondary_phone, email').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
    // Newest first, so a sign-up links to the current lead.
    db.from('leads').select('id, phone, secondary_phone, email').eq('account_id', accountId).eq('contact_id', contactId).order('created_at', { ascending: false }).limit(20),
  ])
  return contact ? { contact: contact as ContactRow, leads: (leads ?? []) as LeadRow[] } : null
}

/** One incoming message (called from the WhatsApp webhook). */
export async function captureChatDetails(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; text: string | null | undefined },
  judge?: Judge,
): Promise<Saved> {
  try {
    const text = String(args.text ?? '')
    if (!/[@\d০-৯]/.test(text)) return NOTHING
    const rec = await load(db, args.accountId, args.contactId)
    if (!rec) return NOTHING
    const { contact, leads } = rec
    // Everything already filled: nothing to look for.
    const needEmail = !contact.email || leads.some((l) => !l.email)
    const needPhone = !contact.secondary_phone || leads.some((l) => !l.secondary_phone)
    if (!needEmail && !needPhone) return NOTHING
    const country = await accountCountry(db, args.accountId)
    const found = await findDetails(
      text,
      { phones: [contact.phone, contact.secondary_phone, ...leads.flatMap((l) => [l.phone, l.secondary_phone])], emails: [contact.email, ...leads.map((l) => l.email)] },
      country,
      judge,
    )
    if (!found.email && !found.phone) return NOTHING
    return await save(db, args.accountId, contact, leads, found, country)
  } catch (err) {
    console.warn('[chat-details] skipped:', (err as Error)?.message)
    return NOTHING
  }
}

export interface ScanResult {
  chats: number
  scanned: number
  contactEmails: number
  contactPhones: number
  leadEmails: number
  leadPhones: number
  linkedSignups: number
  /** Set when the time ran out: run again to carry on. */
  more: boolean
}

/**
 * Every chat's incoming text messages, oldest chats first, for the
 * "Find emails and phones in chats" button. Stops at the deadline.
 */
export async function scanAllChats(db: SupabaseClient, accountId: string, deadline: number, judge?: Judge, afterContactId?: string | null): Promise<ScanResult & { last: string | null }> {
  const res: ScanResult & { last: string | null } = { chats: 0, scanned: 0, contactEmails: 0, contactPhones: 0, leadEmails: 0, leadPhones: 0, linkedSignups: 0, more: false, last: afterContactId ?? null }
  for (;;) {
    let q = db.from('contacts').select('id').eq('account_id', accountId).order('id').limit(200)
    if (res.last) q = q.gt('id', res.last)
    const { data: contacts, error } = await q
    if (error) throw error
    if (!contacts?.length) return res
    for (const c of contacts) {
      if (Date.now() > deadline) {
        res.more = true
        return res
      }
      res.chats++
      res.last = c.id as string
      // The customer's own messages with an @ or a digit in them, newest first.
      const { data: convs } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', c.id)
      const convIds = (convs ?? []).map((x) => x.id as string)
      if (!convIds.length) continue
      const { data: msgs } = await db
        .from('messages')
        .select('content_text')
        .in('conversation_id', convIds)
        .eq('sender_type', 'customer')
        .or('content_text.like.%@%,content_text.like.%0%,content_text.like.%1%,content_text.like.%2%,content_text.like.%3%,content_text.like.%4%,content_text.like.%5%,content_text.like.%6%,content_text.like.%7%,content_text.like.%8%,content_text.like.%9%')
        .order('created_at', { ascending: false })
        .limit(50)
      const texts = (msgs ?? []).map((m) => String(m.content_text ?? '')).filter(Boolean)
      if (!texts.length) continue
      res.scanned++
      // One look per chat: the messages together (newest first, capped).
      const s = await captureChatDetails(db, { accountId, contactId: c.id as string, text: texts.join('\n').slice(0, 4000) }, judge)
      if (s.contactEmail) res.contactEmails++
      if (s.contactPhone) res.contactPhones++
      res.leadEmails += s.leadEmails
      res.leadPhones += s.leadPhones
      if (s.linkedSignup) res.linkedSignups++
    }
    if (contacts.length < 200) return res
  }
}
