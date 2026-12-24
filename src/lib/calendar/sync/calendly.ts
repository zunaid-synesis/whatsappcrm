import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { findOrCreateBookingContact } from '../server'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'
import type { ConnectionRow } from './index'

/**
 * Calendly: bookings made there show up in the CRM calendar, attached to
 * the contact (by phone, then email); cancellations follow. Works with a
 * personal access token. New bookings arrive by webhook where the plan
 * allows it (Standard and up), and by a regular pull on every plan.
 */

const API = 'https://api.calendly.com'

async function cal(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    return await fetch(path.startsWith('http') ? path : `${API}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    })
  } finally {
    clearTimeout(timer)
  }
}

export async function calendlyWhoAmI(token: string): Promise<{ userUri: string; orgUri: string; email: string | null; name: string | null }> {
  const res = await cal(token, '/users/me')
  if (res.status === 401) throw new Error('That Calendly token was not accepted.')
  if (!res.ok) throw new Error(`Calendly answered ${res.status}`)
  const j = (await res.json()) as { resource: { uri: string; current_organization: string; email?: string; name?: string } }
  return { userUri: j.resource.uri, orgUri: j.resource.current_organization, email: j.resource.email ?? null, name: j.resource.name ?? null }
}

/** Try to register a webhook; null if the plan doesn't allow it. */
export async function createCalendlyWebhook(
  token: string,
  args: { url: string; userUri: string; orgUri: string },
): Promise<{ id: string; key: string } | null> {
  const key = randomBytes(24).toString('base64url')
  const res = await cal(token, '/webhook_subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      url: args.url,
      events: ['invitee.created', 'invitee.canceled'],
      organization: args.orgUri,
      user: args.userUri,
      scope: 'user',
      signing_key: key,
    }),
  })
  if (!res.ok) return null
  const j = (await res.json()) as { resource?: { uri?: string } }
  return j.resource?.uri ? { id: j.resource.uri, key } : null
}

export async function deleteCalendlyWebhook(token: string, uri: string): Promise<void> {
  await cal(token, uri, { method: 'DELETE' }).catch(() => null)
}

/** Calendly-Webhook-Signature: "t=<unix>,v1=<hex hmac of `${t}.${body}`>"; 5-minute window. */
export function verifyCalendlySignature(header: string | null, body: string, key: string, now = Date.now()): boolean {
  if (!header) return false
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=') as [string, string]))
  const t = Number(parts.t)
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return false
  const want = createHmac('sha256', key).update(`${parts.t}.${body}`).digest('hex')
  const a = Buffer.from(want)
  const b = Buffer.from(parts.v1)
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface CalendlyBooking {
  eventUri: string
  name: string
  startsAt: string
  endsAt: string
  status: 'active' | 'canceled'
  joinUrl: string | null
  inviteeName: string | null
  inviteeEmail: string | null
  inviteePhone: string | null
  timezone: string | null
  cancelReason: string | null
  answers: { question: string; answer: string }[]
}

/** Shape a webhook invitee payload, or an event + its invitee from the API. */
export function toBooking(event: Record<string, unknown>, invitee: Record<string, unknown> | null): CalendlyBooking | null {
  const uri = event.uri
  if (typeof uri !== 'string' || typeof event.start_time !== 'string' || typeof event.end_time !== 'string') return null
  if (!Number.isFinite(Date.parse(event.start_time)) || !Number.isFinite(Date.parse(event.end_time))) return null
  const loc = (event.location ?? {}) as { join_url?: string; location?: string }
  const join = loc.join_url ?? (typeof loc.location === 'string' && /^https:\/\//.test(loc.location) ? loc.location : null)
  const cancellation = (invitee?.cancellation ?? event.cancellation ?? null) as { reason?: string } | null
  const qa = Array.isArray(invitee?.questions_and_answers)
    ? (invitee!.questions_and_answers as { question?: string; answer?: string }[])
        .filter((q) => q.question && q.answer)
        .map((q) => ({ question: String(q.question).slice(0, 200), answer: String(q.answer).slice(0, 1000) }))
    : []
  const inviteeCanceled = invitee?.status === 'canceled'
  return {
    eventUri: uri,
    name: typeof event.name === 'string' ? event.name.slice(0, 120) : 'Calendly meeting',
    startsAt: new Date(event.start_time).toISOString(),
    endsAt: new Date(event.end_time).toISOString(),
    status: event.status === 'canceled' || inviteeCanceled ? 'canceled' : 'active',
    joinUrl: join ?? null,
    inviteeName: typeof invitee?.name === 'string' ? invitee.name.slice(0, 120) : null,
    inviteeEmail: typeof invitee?.email === 'string' ? invitee.email.slice(0, 320) : null,
    inviteePhone: typeof invitee?.text_reminder_number === 'string' ? invitee.text_reminder_number : null,
    timezone: typeof invitee?.timezone === 'string' ? invitee.timezone : null,
    cancelReason: cancellation?.reason ? String(cancellation.reason).slice(0, 500) : null,
    answers: qa,
  }
}

/**
 * Create or update the CRM meeting for a Calendly booking. Returns what
 * happened so the caller can alert the host.
 */
export async function upsertCalendlyMeeting(
  db: SupabaseClient,
  conn: Pick<ConnectionRow, 'user_id'>,
  b: CalendlyBooking,
): Promise<{ id: string; change: 'booked' | 'rescheduled' | 'cancelled' } | null> {
  const { data: host } = await db.from('profiles').select('account_id').eq('user_id', conn.user_id).maybeSingle()
  const accountId = host?.account_id as string | undefined
  if (!accountId) return null
  const { data: existing } = await db
    .from('meetings')
    .select('id, status, starts_at, ends_at')
    .eq('host_user_id', conn.user_id)
    .contains('external_ids', { calendly_event: b.eventUri })
    .maybeSingle()

  if (existing) {
    if (b.status === 'canceled') {
      if (existing.status !== 'scheduled') return null
      await db
        .from('meetings')
        .update({ status: 'cancelled', cancel_reason: b.cancelReason ?? 'Cancelled in Calendly', updated_at: new Date().toISOString() })
        .eq('id', existing.id)
      return { id: existing.id as string, change: 'cancelled' }
    }
    if (existing.starts_at && Date.parse(existing.starts_at as string) !== Date.parse(b.startsAt)) {
      await db.from('meetings').update({ starts_at: b.startsAt, ends_at: b.endsAt, updated_at: new Date().toISOString() }).eq('id', existing.id)
      return { id: existing.id as string, change: 'rescheduled' }
    }
    return null
  }
  if (b.status === 'canceled') return null

  // The contact: by phone, then email. Without a phone we only match.
  let contactId: string | null = null
  const phone = b.inviteePhone && normalizePhone(b.inviteePhone) ? b.inviteePhone : null
  if (phone) {
    contactId = await findOrCreateBookingContact(db, accountId, conn.user_id, {
      name: b.inviteeName ?? phone,
      phone,
      email: b.inviteeEmail,
      company: null,
    })
  } else if (b.inviteeEmail) {
    const { data } = await db.from('contacts').select('id').eq('account_id', accountId).ilike('email', b.inviteeEmail).limit(1).maybeSingle()
    contactId = (data?.id as string | undefined) ?? null
  }
  const { data: conv } = contactId
    ? await db
        .from('conversations')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
    : { data: null }

  const { data, error } = await db
    .from('meetings')
    .insert({
      account_id: accountId,
      host_user_id: conn.user_id,
      contact_id: contactId,
      conversation_id: (conv?.id as string | undefined) ?? null,
      title: `${b.name}: ${b.inviteeName ?? b.inviteeEmail ?? 'Guest'}`.slice(0, 200),
      starts_at: b.startsAt,
      ends_at: b.endsAt,
      status: 'scheduled',
      meeting_url: b.joinUrl,
      guest_name: b.inviteeName,
      guest_email: b.inviteeEmail,
      guest_phone: phone,
      guest_timezone: b.timezone,
      answers: b.answers.length ? { calendly: b.answers } : {},
      source: 'calendly',
      external_ids: { calendly_event: b.eventUri },
      created_by: conn.user_id,
    })
    .select('id')
    .single()
  if (error) {
    console.warn('[calendly] insert failed:', error.message)
    return null
  }
  return { id: data.id as string, change: 'booked' }
}

/** Pull upcoming Calendly bookings (all plans). */
export async function pullCalendly(
  db: SupabaseClient,
  conn: ConnectionRow,
  now = Date.now(),
): Promise<{ id: string; change: 'booked' | 'rescheduled' | 'cancelled' }[]> {
  let token: string
  try {
    token = decrypt(conn.access_token_enc ?? '')
  } catch {
    throw new Error('The Calendly token could not be read. Please connect again.')
  }
  if (!conn.calendly_user_uri) return []
  const changes: { id: string; change: 'booked' | 'rescheduled' | 'cancelled' }[] = []
  // Events we already have only need their status checked.
  const { data: known } = await db
    .from('meetings')
    .select('external_ids, status')
    .eq('host_user_id', conn.user_id)
    .eq('source', 'calendly')
    .gte('starts_at', new Date(now - 86400_000).toISOString())
  const knownStatus = new Map<string, string>()
  for (const k of known ?? []) {
    const uri = ((k.external_ids ?? {}) as Record<string, string>).calendly_event
    if (uri) knownStatus.set(uri, k.status as string)
  }

  let next: string | null =
    `/scheduled_events?user=${encodeURIComponent(conn.calendly_user_uri)}&min_start_time=${encodeURIComponent(new Date(now - 86400_000).toISOString())}` +
    `&max_start_time=${encodeURIComponent(new Date(now + 120 * 86400_000).toISOString())}&count=100&sort=start_time:asc`
  for (let page = 0; page < 3 && next; page++) {
    const res = await cal(token, next)
    if (res.status === 401) throw new Error('Calendly no longer accepts this token. Please connect again.')
    if (!res.ok) throw new Error(`Calendly answered ${res.status}`)
    const j = (await res.json()) as { collection: Record<string, unknown>[]; pagination?: { next_page?: string | null } }
    for (const ev of j.collection ?? []) {
      const uri = ev.uri as string
      const have = knownStatus.get(uri)
      const canceled = ev.status === 'canceled'
      if (have && !(canceled && have === 'scheduled')) {
        // Known: only a moved time matters (status unchanged).
        const b = toBooking(ev, null)
        if (b && !canceled) {
          const r = await upsertCalendlyMeeting(db, conn, b)
          if (r) changes.push(r)
        }
        continue
      }
      if (!have && canceled) continue
      let invitee: Record<string, unknown> | null = null
      if (!have) {
        const ir = await cal(token, `${uri}/invitees?count=1`)
        if (ir.ok) invitee = (((await ir.json()) as { collection?: Record<string, unknown>[] }).collection ?? [])[0] ?? null
      }
      const b = toBooking(ev, invitee)
      if (!b) continue
      const r = await upsertCalendlyMeeting(db, conn, b)
      if (r) changes.push(r)
    }
    next = j.pagination?.next_page ?? null
  }
  await db
    .from('calendar_connections')
    .update({ status: 'active', last_error: null, last_synced_at: new Date(now).toISOString(), updated_at: new Date().toISOString() })
    .eq('id', conn.id)
  return changes
}

export const sealToken = (t: string) => encrypt(t)
