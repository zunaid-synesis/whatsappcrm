import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { parseIcalBusy, type ExternalBusyItem } from './ical'
import { safeFetchText } from './safe-fetch'
import {
  createEvent,
  deleteEvent,
  getEvent,
  listBusy,
  refreshTokens,
  updateEventTimes,
  type OAuthProvider,
} from './providers'

export interface ConnectionRow {
  id: string
  user_id: string
  provider: 'google' | 'microsoft' | 'calendly' | 'ical'
  label: string | null
  external_account: string | null
  access_token_enc: string | null
  refresh_token_enc: string | null
  token_expires_at: string | null
  ical_url_enc: string | null
  calendly_user_uri: string | null
  calendly_org_uri: string | null
  webhook_id: string | null
  webhook_key_enc: string | null
  check_busy: boolean
  write_events: boolean
  status: 'active' | 'error'
  last_error: string | null
  last_synced_at: string | null
}

export const CONNECTION_COLUMNS =
  'id, user_id, provider, label, external_account, access_token_enc, refresh_token_enc, token_expires_at, ical_url_enc, calendly_user_uri, calendly_org_uri, webhook_id, webhook_key_enc, check_busy, write_events, status, last_error, last_synced_at'

/** Busy cache is refreshed on demand when older than this. */
export const BUSY_STALE_MS = 10 * 60_000
/** How far ahead busy times are read. */
export const BUSY_AHEAD_MS = 120 * 86400_000

const open = (v: string | null | undefined): string | null => {
  if (!v) return null
  try {
    return decrypt(v)
  } catch {
    return null
  }
}

async function markError(db: SupabaseClient, id: string, message: string) {
  await db
    .from('calendar_connections')
    .update({ status: 'error', last_error: message.slice(0, 500), updated_at: new Date().toISOString() })
    .eq('id', id)
}

/** A valid access token for a Google / Microsoft connection (refreshed if needed). */
export async function accessToken(db: SupabaseClient, conn: ConnectionRow): Promise<string> {
  const current = open(conn.access_token_enc)
  const exp = conn.token_expires_at ? Date.parse(conn.token_expires_at) : 0
  if (current && exp - Date.now() > 120_000) return current
  const refresh = open(conn.refresh_token_enc)
  if (!refresh) throw new Error('Sign-in expired. Please connect again.')
  try {
    const t = await refreshTokens(conn.provider as OAuthProvider, refresh)
    const patch: Record<string, unknown> = {
      access_token_enc: encrypt(t.accessToken),
      token_expires_at: new Date(t.expiresAt).toISOString(),
      updated_at: new Date().toISOString(),
    }
    // Microsoft rotates refresh tokens.
    if (t.refreshToken) patch.refresh_token_enc = encrypt(t.refreshToken)
    await db.from('calendar_connections').update(patch).eq('id', conn.id)
    conn.access_token_enc = patch.access_token_enc as string
    conn.token_expires_at = patch.token_expires_at as string
    return t.accessToken
  } catch (err) {
    const msg = (err as Error).message
    if (/invalid_grant|AADSTS700082|AADSTS50173|revoked/i.test(msg)) await markError(db, conn.id, 'Sign-in expired. Please connect again.')
    throw err
  }
}

/** Ids of events we wrote ourselves (they're CRM meetings already). */
async function ownEventIds(db: SupabaseClient, userId: string): Promise<Set<string>> {
  const { data } = await db
    .from('meetings')
    .select('external_ids')
    .eq('host_user_id', userId)
    .gte('ends_at', new Date(Date.now() - 86400_000).toISOString())
    .limit(2000)
  const ids = new Set<string>()
  for (const m of data ?? []) {
    const x = (m.external_ids ?? {}) as Record<string, unknown>
    for (const k of ['google_event_id', 'microsoft_event_id', 'calendly_event']) if (typeof x[k] === 'string') ids.add(x[k] as string)
  }
  return ids
}

/** Read one connection's busy times into the cache. */
export async function syncConnectionBusy(db: SupabaseClient, conn: ConnectionRow, now = Date.now()): Promise<number> {
  const from = now - 86400_000
  const to = now + BUSY_AHEAD_MS
  let items: ExternalBusyItem[]
  try {
    if (conn.provider === 'ical') {
      const url = open(conn.ical_url_enc)
      if (!url) throw new Error('The link could not be read. Please add it again.')
      items = parseIcalBusy(await safeFetchText(url), from, to)
    } else if (conn.provider === 'google' || conn.provider === 'microsoft') {
      items = await listBusy(conn.provider, await accessToken(db, conn), from, to)
    } else {
      return 0
    }
  } catch (err) {
    await markError(db, conn.id, (err as Error).message || 'Sync failed')
    throw err
  }
  const own = await ownEventIds(db, conn.user_id)
  const rows = items
    .filter((i) => !(i.externalId && own.has(i.externalId)))
    .slice(0, 5000)
    .map((i) => ({
      connection_id: conn.id,
      user_id: conn.user_id,
      starts_at: new Date(i.start).toISOString(),
      ends_at: new Date(i.end).toISOString(),
      title: i.title,
    }))
  await db.from('external_busy').delete().eq('connection_id', conn.id)
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from('external_busy').insert(rows.slice(i, i + 500))
    if (error) throw error
  }
  await db
    .from('calendar_connections')
    .update({ status: 'active', last_error: null, last_synced_at: new Date(now).toISOString(), updated_at: new Date().toISOString() })
    .eq('id', conn.id)
  return rows.length
}

export async function loadConnections(db: SupabaseClient, userId: string): Promise<ConnectionRow[]> {
  const { data } = await db.from('calendar_connections').select(CONNECTION_COLUMNS).eq('user_id', userId)
  return (data ?? []) as ConnectionRow[]
}

/**
 * Refresh a host's stale busy caches, waiting at most `budgetMs` (the
 * public booking page must stay fast; a slow calendar just finishes in
 * the background of this request or on the next one).
 */
export async function ensureFreshBusy(db: SupabaseClient, userId: string, budgetMs = 3500): Promise<void> {
  const conns = (await loadConnections(db, userId)).filter(
    (c) =>
      c.check_busy &&
      c.provider !== 'calendly' &&
      (!c.last_synced_at || Date.now() - Date.parse(c.last_synced_at) > BUSY_STALE_MS),
  )
  if (!conns.length) return
  const work = Promise.allSettled(conns.map((c) => syncConnectionBusy(db, c)))
  await Promise.race([work, new Promise((r) => setTimeout(r, budgetMs))])
}

/** Cached busy times for a host (from linked calendars). */
export async function loadExternalBusy(
  db: SupabaseClient,
  userId: string,
  fromMs: number,
  toMs: number,
): Promise<{ start: number; end: number; title: string | null }[]> {
  const { data } = await db
    .from('external_busy')
    .select('starts_at, ends_at, title, connection:calendar_connections!inner(check_busy)')
    .eq('user_id', userId)
    .eq('connection.check_busy', true)
    .lt('starts_at', new Date(toMs).toISOString())
    .gt('ends_at', new Date(fromMs).toISOString())
    .limit(5000)
  return (data ?? []).map((b) => ({
    start: Date.parse(b.starts_at as string),
    end: Date.parse(b.ends_at as string),
    title: (b.title as string | null) ?? null,
  }))
}

// ---------- writing CRM meetings to Google / Outlook ----------

/** The connection bookings are written to: Google first, else Microsoft. */
export function writeTarget(conns: ConnectionRow[]): ConnectionRow | null {
  return (
    conns.find((c) => c.provider === 'google' && c.write_events && c.status === 'active') ??
    conns.find((c) => c.provider === 'microsoft' && c.write_events && c.status === 'active') ??
    null
  )
}

interface MeetingForCalendar {
  id: string
  host_user_id: string
  title: string
  starts_at: string
  ends_at: string
  status: string
  source: string
  meeting_url: string | null
  guest_name: string | null
  guest_email: string | null
  guest_phone: string | null
  notes: string | null
  external_ids: Record<string, unknown> | null
}

/**
 * Mirror a CRM meeting into the host's Google / Outlook calendar:
 * create it (with a Meet / Teams link and the guest invited, so the
 * calendar emails the invite), move it, or cancel it. On create, a
 * Meet / Teams link becomes the meeting link ("auto, else the fixed
 * link"). Returns the join link if a new one was made. Never throws.
 */
export async function mirrorMeeting(
  db: SupabaseClient,
  meetingId: string,
  event: 'booked' | 'rescheduled' | 'cancelled',
): Promise<string | null> {
  try {
    const { data } = await db
      .from('meetings')
      .select('id, host_user_id, title, starts_at, ends_at, status, source, meeting_url, guest_name, guest_email, guest_phone, notes, external_ids')
      .eq('id', meetingId)
      .maybeSingle()
    const m = data as MeetingForCalendar | null
    // Calendly writes to the host's calendar itself.
    if (!m || m.source === 'calendly') return null
    const conns = await loadConnections(db, m.host_user_id)
    const ext = (m.external_ids ?? {}) as Record<string, string>
    const existing = ext.google_event_id
      ? { provider: 'google' as const, id: ext.google_event_id }
      : ext.microsoft_event_id
        ? { provider: 'microsoft' as const, id: ext.microsoft_event_id }
        : null

    if (existing) {
      const conn = conns.find((c) => c.provider === existing.provider)
      if (!conn) return null
      const token = await accessToken(db, conn)
      if (event === 'cancelled' || m.status === 'cancelled') await deleteEvent(existing.provider, token, existing.id)
      else await updateEventTimes(existing.provider, token, existing.id, m.starts_at, m.ends_at)
      return null
    }

    if (event === 'cancelled' || m.status !== 'scheduled') return null
    const conn = writeTarget(conns)
    if (!conn) return null
    const token = await accessToken(db, conn)
    const guest = [m.guest_name, m.guest_phone, m.guest_email].filter(Boolean).join(' · ')
    const result = await createEvent(conn.provider as OAuthProvider, token, {
      title: m.title,
      description: [guest && `Guest: ${guest}`, m.notes, 'Booked through the CRM.'].filter(Boolean).join('\n'),
      startsAt: m.starts_at,
      endsAt: m.ends_at,
      guestEmail: m.guest_email,
      guestName: m.guest_name,
      location: m.meeting_url,
      // Bookings get an automatic link; a meeting added by hand keeps the
      // link typed in for it.
      online: m.source === 'booking_page' || !m.meeting_url,
    })
    const key = conn.provider === 'google' ? 'google_event_id' : 'microsoft_event_id'
    const patch: Record<string, unknown> = { external_ids: { ...ext, [key]: result.eventId } }
    if (result.joinUrl) patch.meeting_url = result.joinUrl
    await db.from('meetings').update(patch).eq('id', m.id)
    return result.joinUrl
  } catch (err) {
    console.warn('[calendar] mirror failed:', (err as Error)?.message)
    return null
  }
}

/**
 * Pick up changes made in Google / Outlook to events we wrote: moved
 * there → moved here; deleted there → cancelled here. Returns the
 * changes so the caller can tell the customer.
 */
export async function reconcileMirrored(
  db: SupabaseClient,
  userId: string,
): Promise<{ id: string; change: 'rescheduled' | 'cancelled' }[]> {
  const conns = (await loadConnections(db, userId)).filter((c) => c.provider === 'google' || c.provider === 'microsoft')
  if (!conns.length) return []
  const { data } = await db
    .from('meetings')
    .select('id, starts_at, ends_at, external_ids')
    .eq('host_user_id', userId)
    .eq('status', 'scheduled')
    .gt('starts_at', new Date().toISOString())
    .lte('starts_at', new Date(Date.now() + BUSY_AHEAD_MS).toISOString())
    .limit(100)
  const changes: { id: string; change: 'rescheduled' | 'cancelled' }[] = []
  for (const m of data ?? []) {
    const ext = (m.external_ids ?? {}) as Record<string, string>
    const provider: OAuthProvider | null = ext.google_event_id ? 'google' : ext.microsoft_event_id ? 'microsoft' : null
    if (!provider) continue
    const conn = conns.find((c) => c.provider === provider)
    if (!conn || conn.status !== 'active') continue
    try {
      const ev = await getEvent(provider, await accessToken(db, conn), provider === 'google' ? ext.google_event_id : ext.microsoft_event_id)
      if (ev.state === 'gone') {
        await db
          .from('meetings')
          .update({ status: 'cancelled', cancel_reason: `Removed in ${provider === 'google' ? 'Google Calendar' : 'Outlook'}`, updated_at: new Date().toISOString() })
          .eq('id', m.id)
          .eq('status', 'scheduled')
        changes.push({ id: m.id as string, change: 'cancelled' })
      } else if (
        Date.parse(ev.startsAt) !== Date.parse(m.starts_at as string) ||
        Date.parse(ev.endsAt) !== Date.parse(m.ends_at as string)
      ) {
        const { error } = await db
          .from('meetings')
          .update({ starts_at: ev.startsAt, ends_at: ev.endsAt, updated_at: new Date().toISOString() })
          .eq('id', m.id)
        if (!error) changes.push({ id: m.id as string, change: 'rescheduled' })
      }
    } catch (err) {
      console.warn('[calendar] reconcile failed:', (err as Error)?.message)
    }
  }
  return changes
}
