import { createHash, randomBytes } from 'node:crypto'
import { encrypt } from '@/lib/whatsapp/encryption'
import { verifyBookingLink } from './link-token'
import { ensureFreshBusy, loadExternalBusy } from './sync'
import type { SupabaseClient } from '@supabase/supabase-js'
import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe'
import { accountCountry } from '@/lib/phone/account-country'
import { emailKey, samePhone, storablePhone } from '@/lib/phone/normalize'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import { EMPTY_BRANDING, resolveBranding, type BrandingSettings, type ResolvedBranding } from '@/lib/branding/branding'
import type { DateOverride, WeeklyHours } from './availability'
import type { BusyInterval, SlotRules } from './slots'
import { checkRecord } from '@/lib/duplicates/server'

export interface BookingPageRow {
  id: string
  user_id: string
  slug: string
  title: string
  welcome_text: string | null
  enabled: boolean
  timezone: string
  weekly_hours: WeeklyHours
  date_overrides: DateOverride[]
  fixed_meeting_url: string | null
  notify_customer: boolean
  reminder_offsets_min: number[]
  wa_template: { name: string; language?: string | null } | null
  /** Bookings wait for the host to accept them (migration 092). */
  require_approval: boolean
}

export interface MeetingTypeRow {
  id: string
  booking_page_id: string
  slug: string
  name: string
  description: string | null
  duration_min: number
  slot_step_min: number
  buffer_before_min: number
  buffer_after_min: number
  min_notice_min: number
  max_days_ahead: number
  require_email: boolean
  ask_company: boolean
  enabled: boolean
  position: number
}

export interface PublicBookingPage {
  page: BookingPageRow
  types: MeetingTypeRow[]
  host: { name: string; avatar_url: string | null; account_id: string }
  branding: ResolvedBranding
}

export const PAGE_COLUMNS =
  'id, user_id, slug, title, welcome_text, enabled, timezone, weekly_hours, date_overrides, fixed_meeting_url, notify_customer, reminder_offsets_min, wa_template, require_approval'
export const TYPE_COLUMNS =
  'id, booking_page_id, slug, name, description, duration_min, slot_step_min, buffer_before_min, buffer_after_min, min_notice_min, max_days_ahead, require_email, ask_company, enabled, position'

/** What the Calendar page needs for each meeting. */
export const MEETING_COLUMNS =
  'id, host_user_id, meeting_type_id, contact_id, conversation_id, title, starts_at, ends_at, status, meeting_url, guest_name, guest_email, guest_phone, guest_timezone, answers, notes, source, cancel_reason, accepted_at, created_at, contact:contacts(id, name, phone, email, company)'

/** An enabled booking page with its enabled meeting types, or null. */
export async function loadPublicBookingPage(db: SupabaseClient, slug: string): Promise<PublicBookingPage | null> {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null
  const { data: page } = await db.from('booking_pages').select(PAGE_COLUMNS).eq('slug', slug).eq('enabled', true).maybeSingle()
  if (!page) return null
  const [{ data: types }, { data: profile }] = await Promise.all([
    db.from('meeting_types').select(TYPE_COLUMNS).eq('booking_page_id', page.id).eq('enabled', true).order('position'),
    db.from('profiles').select('full_name, email, avatar_url, account_id').eq('user_id', page.user_id).maybeSingle(),
  ])
  if (!profile?.account_id || !types?.length) return null
  const { data: brand } = await db
    .from('account_branding')
    .select('app_name, logo_url, brand_color, chrome_color, default_mode, font, font_scale')
    .eq('account_id', profile.account_id)
    .maybeSingle()
  return {
    page: page as BookingPageRow,
    types: types as MeetingTypeRow[],
    host: {
      name: (profile.full_name as string | null)?.trim() || (page.title as string) || 'Your host',
      avatar_url: (profile.avatar_url as string | null) ?? null,
      account_id: profile.account_id as string,
    },
    branding: resolveBranding((brand as BrandingSettings | null) ?? EMPTY_BRANDING),
  }
}

export function slotRules(page: BookingPageRow, type: MeetingTypeRow): SlotRules {
  return {
    timezone: page.timezone,
    weekly_hours: page.weekly_hours ?? {},
    date_overrides: Array.isArray(page.date_overrides) ? page.date_overrides : [],
    duration_min: type.duration_min,
    slot_step_min: type.slot_step_min,
    buffer_before_min: type.buffer_before_min,
    buffer_after_min: type.buffer_after_min,
    min_notice_min: type.min_notice_min,
    max_days_ahead: type.max_days_ahead,
  }
}

/** The host's scheduled meetings overlapping [from, to] (plus a day of slack). */
export async function loadBusy(db: SupabaseClient, hostUserId: string, fromMs: number, toMs: number): Promise<BusyInterval[]> {
  const pad = 24 * 60 * 60 * 1000
  // Linked calendars (Google, Outlook, iCal links): refresh a stale cache
  // first, within a small time budget.
  await ensureFreshBusy(db, hostUserId).catch(() => undefined)
  const [{ data }, external] = await Promise.all([
    db
      .from('meetings')
      .select('starts_at, ends_at')
      .eq('host_user_id', hostUserId)
      // A waiting request holds its slot too.
      .in('status', ['scheduled', 'requested'])
      .lt('starts_at', new Date(toMs + pad).toISOString())
      .gt('ends_at', new Date(fromMs - pad).toISOString()),
    loadExternalBusy(db, hostUserId, fromMs - pad, toMs + pad).catch(() => []),
  ])
  return [
    ...(data ?? []).map((m) => ({ start: Date.parse(m.starts_at as string), end: Date.parse(m.ends_at as string) })),
    ...external.map((b) => ({ start: b.start, end: b.end })),
  ]
}

/** A random manage-link token and the hash that is stored. */
export function newManageToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString('base64url')
  return { token, hash: hashManageToken(token) }
}

export function hashManageToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function isManageToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{32}$/.test(token)
}

/**
 * The contact a booking belongs to: matched by phone, else by email,
 * else created. Never throws; null if it can't be resolved.
 */
export async function findOrCreateBookingContact(
  db: SupabaseClient,
  accountId: string,
  hostUserId: string,
  guest: { name: string; phone: string; email: string | null; company: string | null },
): Promise<string | null> {
  try {
    const country = await accountCountry(db, accountId)
    // Saved in full international form when the number clearly fits the
    // workspace's country ("01712…" → "+8801712…"); otherwise as typed.
    guest = { ...guest, phone: storablePhone(guest.phone, country) ?? '', email: emailKey(guest.email) }
    if (normalizePhone(guest.phone)) {
      const byPhone = await findExistingContact(db, accountId, guest.phone, country)
      if (byPhone) {
        await fillBlanks(db, byPhone as Record<string, unknown> & { id: string }, guest)
        return byPhone.id
      }
    }
    if (guest.email) {
      const { data: byEmail } = await db
        .from('contacts')
        .select('id, name, email, company, phone')
        .eq('account_id', accountId)
        .ilike('email', guest.email)
        .limit(1)
        .maybeSingle()
      // Same email but a different phone is not proof of one person: make a
      // new contact; the duplicate check will suggest the pair instead.
      const otherPhone = byEmail && normalizePhone((byEmail.phone as string | null) ?? '') && normalizePhone(guest.phone)
        && !samePhone(byEmail.phone as string, guest.phone, country)
      if (byEmail && !otherPhone) return byEmail.id as string
    }
    const { data, error } = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: hostUserId,
        phone: guest.phone,
        name: guest.name,
        email: guest.email,
        company: guest.company,
      })
      .select('id')
      .single()
    if (error) {
      if (isUniqueViolation(error)) {
        const again = await findExistingContact(db, accountId, guest.phone, country)
        return again?.id ?? null
      }
      console.error('[booking] contact insert failed:', error.message)
      return null
    }
    await checkRecord(db, accountId, 'contact', data.id as string)
    return data.id as string
  } catch (err) {
    console.error('[booking] contact lookup failed:', err)
    return null
  }
}

async function fillBlanks(
  db: SupabaseClient,
  existing: Record<string, unknown> & { id: string },
  guest: { name: string; email: string | null; company: string | null },
) {
  const patch: Record<string, string> = {}
  if (!existing.name && guest.name) patch.name = guest.name
  if (!existing.email && guest.email) patch.email = guest.email
  if (!existing.company && guest.company) patch.company = guest.company
  if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', existing.id)
}

/** Postgres exclusion violation: the host already has a meeting then. */
export function isDoubleBooking(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23P01'
}

/** The guest's manage token, stored encrypted for later messages. */
export function sealManageToken(token: string): string | null {
  try {
    return encrypt(token)
  } catch {
    return null
  }
}

export interface LinkedGuest {
  contactId: string
  conversationId: string
  prefill: { name: string; phone: string; email: string; company: string }
}

/**
 * A personal link's contact and chat, checked against the host's
 * workspace (and that the chat is that contact's). Null if anything
 * doesn't match: the page then works as a normal public page.
 */
export async function resolveLinkedGuest(
  db: SupabaseClient,
  accountId: string,
  token: unknown,
): Promise<LinkedGuest | null> {
  const claims = verifyBookingLink(token)
  if (!claims) return null
  const [{ data: contact }, { data: conv }] = await Promise.all([
    db.from('contacts').select('id, name, phone, email, company').eq('id', claims.contactId).eq('account_id', accountId).maybeSingle(),
    db.from('conversations').select('id').eq('id', claims.conversationId).eq('account_id', accountId).eq('contact_id', claims.contactId).maybeSingle(),
  ])
  if (!contact || !conv) return null
  const phone = (contact.phone as string | null) ?? ''
  return {
    contactId: claims.contactId,
    conversationId: claims.conversationId,
    prefill: {
      name: (contact.name as string | null) ?? '',
      phone: phone && /^\d+$/.test(phone) ? `+${phone}` : phone,
      email: (contact.email as string | null) ?? '',
      company: (contact.company as string | null) ?? '',
    },
  }
}
