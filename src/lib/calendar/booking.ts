import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import { isValidTimeZone } from './tz'
import { isSlotAvailable } from './slots'
import {
  findOrCreateBookingContact,
  isDoubleBooking,
  loadBusy,
  newManageToken,
  sealManageToken,
  slotRules,
  type MeetingTypeRow,
  type PublicBookingPage,
} from './server'

export interface GuestInput {
  name: string
  phone: string
  email: string | null
  company: string | null
  notes: string | null
  timezone: string | null
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

export function validateGuest(raw: unknown, type: Pick<MeetingTypeRow, 'require_email' | 'ask_company'>):
  | { ok: true; value: GuestInput }
  | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const name = str(r.name, 120)
  const phone = str(r.phone, 40)
  const email = str(r.email, 254)
  const company = type.ask_company ? str(r.company, 120) : ''
  const notes = str(r.notes, 1000)
  const tz = typeof r.timezone === 'string' && isValidTimeZone(r.timezone) ? r.timezone : null
  if (name.length < 2) return { ok: false, error: 'Please enter your name.' }
  const digits = normalizePhone(phone)
  if (digits.length < 7 || digits.length > 15 || !/^\+?[\d\s().-]+$/.test(phone)) {
    return { ok: false, error: 'Please enter your phone number with country code.' }
  }
  if (email && !EMAIL.test(email)) return { ok: false, error: 'Please enter a valid email.' }
  if (type.require_email && !email) return { ok: false, error: 'Please enter your email.' }
  return {
    ok: true,
    value: {
      name,
      phone: phone.startsWith('+') ? `+${digits}` : digits,
      email: email || null,
      company: company || null,
      notes: notes || null,
      timezone: tz,
    },
  }
}

export interface BookedMeeting {
  id: string
  title: string
  starts_at: string
  ends_at: string
  /** Hidden (null) while the booking is a request. */
  meeting_url: string | null
  /** 'requested' when the host must accept it first. */
  status: 'scheduled' | 'requested'
  host_name: string
  timezone: string | null
}

export type BookingResult =
  | { ok: true; meeting: BookedMeeting; manageToken: string }
  | { ok: false; status: number; error: string }

/**
 * Book `startMs` on `type` for a guest. Re-checks the slot against the
 * host's hours and calendar, then inserts; the database exclusion
 * constraint is the final guard against two guests racing for a slot.
 */
export async function createBooking(
  db: SupabaseClient,
  booking: PublicBookingPage,
  type: MeetingTypeRow,
  startMs: number,
  guest: GuestInput,
  opts: { now?: number; contactId?: string | null; conversationId?: string | null } = {},
): Promise<BookingResult> {
  const now = opts.now ?? Date.now()
  const rules = slotRules(booking.page, type)
  const busy = await loadBusy(db, booking.page.user_id, startMs, startMs + type.duration_min * 60_000)
  if (!isSlotAvailable(rules, busy, startMs, now)) {
    return { ok: false, status: 409, error: 'That time was just taken. Please pick another.' }
  }

  const contactId =
    opts.contactId ??
    (await findOrCreateBookingContact(db, booking.host.account_id, booking.page.user_id, guest))
  const { token, hash } = newManageToken()
  const title = `${type.name}: ${guest.name}${guest.company ? ` (${guest.company})` : ''}`.slice(0, 200)
  const row = {
    account_id: booking.host.account_id,
    host_user_id: booking.page.user_id,
    meeting_type_id: type.id,
    contact_id: contactId,
    conversation_id: opts.conversationId ?? null,
    title,
    starts_at: new Date(startMs).toISOString(),
    ends_at: new Date(startMs + type.duration_min * 60_000).toISOString(),
    // With approval on, the booking waits for the host; it still holds the slot.
    status: booking.page.require_approval ? 'requested' : 'scheduled',
    meeting_url: booking.page.fixed_meeting_url,
    guest_name: guest.name,
    guest_email: guest.email,
    guest_phone: guest.phone,
    guest_timezone: guest.timezone,
    answers: { company: guest.company, notes: guest.notes },
    source: 'booking_page',
    manage_token_hash: hash,
    manage_token_enc: sealManageToken(token),
  }
  const { data, error } = await db.from('meetings').insert(row).select('id, title, starts_at, ends_at, meeting_url, status').single()
  if (error) {
    if (isDoubleBooking(error)) return { ok: false, status: 409, error: 'That time was just taken. Please pick another.' }
    console.error('[booking] insert failed:', error.message)
    return { ok: false, status: 500, error: 'Could not book right now. Please try again.' }
  }
  return {
    ok: true,
    manageToken: token,
    meeting: {
      id: data.id as string,
      title: data.title as string,
      starts_at: data.starts_at as string,
      ends_at: data.ends_at as string,
      meeting_url: data.status === 'requested' ? null : ((data.meeting_url as string | null) ?? null),
      status: data.status === 'requested' ? 'requested' : 'scheduled',
      host_name: booking.host.name,
      timezone: guest.timezone,
    },
  }
}
