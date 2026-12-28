import { after, NextResponse } from 'next/server'
import { afterMeetingChange } from '@/lib/calendar/notify'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { isSlotAvailable } from '@/lib/calendar/slots'
import {
  PAGE_COLUMNS,
  TYPE_COLUMNS,
  hashManageToken,
  isDoubleBooking,
  isManageToken,
  loadBusy,
  slotRules,
  type BookingPageRow,
  type MeetingTypeRow,
} from '@/lib/calendar/server'

const COLUMNS = 'id, host_user_id, meeting_type_id, title, starts_at, ends_at, status, meeting_url, guest_name, guest_timezone'

async function load(token: string) {
  const db = supabaseAdmin()
  const { data: meeting } = await db
    .from('meetings')
    .select(COLUMNS)
    .eq('manage_token_hash', hashManageToken(token))
    .maybeSingle()
  if (!meeting) return null
  const [{ data: type }, { data: page }, { data: host }] = await Promise.all([
    meeting.meeting_type_id
      ? db.from('meeting_types').select(TYPE_COLUMNS).eq('id', meeting.meeting_type_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from('booking_pages').select(PAGE_COLUMNS).eq('user_id', meeting.host_user_id).maybeSingle(),
    db.from('profiles').select('full_name').eq('user_id', meeting.host_user_id).maybeSingle(),
  ])
  return {
    db,
    meeting,
    type: type as MeetingTypeRow | null,
    page: page as BookingPageRow | null,
    hostName: (host?.full_name as string | null) ?? '',
  }
}

// Public (with the guest's secret link): the booking, for the manage page.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const limit = checkRateLimit(`book-manage:${getClientIp(request)}`, { limit: 30, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  if (!isManageToken(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const found = await load(token)
  if (!found) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { meeting, type, page, hostName } = found
  return NextResponse.json({
    meeting: {
      title: meeting.title,
      starts_at: meeting.starts_at,
      ends_at: meeting.ends_at,
      status: meeting.status,
      // The join link only once the host has accepted.
      meeting_url: meeting.status === 'scheduled' ? meeting.meeting_url : null,
      guest_name: meeting.guest_name,
      host_name: hostName,
    },
    reschedule:
      page?.enabled && type?.enabled && (meeting.status === 'scheduled' || meeting.status === 'requested')
        ? { page_slug: page.slug, type_slug: type.slug, duration_min: type.duration_min }
        : null,
  })
}

// Cancel or move the booking.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const limit = checkRateLimit(`book-manage-w:${getClientIp(request)}`, { limit: 10, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  if (!isManageToken(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const found = await load(token)
  if (!found) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const { db, meeting, type, page } = found
  // A waiting request can be moved or withdrawn like a booked meeting.
  if (meeting.status !== 'scheduled' && meeting.status !== 'requested') {
    return NextResponse.json({ error: 'This meeting is no longer scheduled.' }, { status: 409 })
  }
  if (Date.parse(meeting.starts_at as string) < Date.now()) {
    return NextResponse.json({ error: 'This meeting has already started.' }, { status: 409 })
  }

  const body = (await request.json().catch(() => null)) as { action?: string; reason?: unknown; start?: unknown } | null
  if (body?.action === 'cancel') {
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) || null : null
    const { error } = await db
      .from('meetings')
      .update({ status: 'cancelled', cancel_reason: reason, updated_at: new Date().toISOString() })
      .eq('id', meeting.id)
    if (error) throw error
    const origin = new URL(request.url).origin
    after(() => afterMeetingChange(meeting.id as string, 'cancelled', { origin }))
    return NextResponse.json({ ok: true, status: 'cancelled' })
  }

  if (body?.action === 'reschedule') {
    if (!page?.enabled || !type?.enabled) {
      return NextResponse.json({ error: 'Rescheduling is not available. Please contact your host.' }, { status: 409 })
    }
    const start = Date.parse(typeof body.start === 'string' ? body.start : '')
    if (!Number.isFinite(start)) return NextResponse.json({ error: 'Pick a time.' }, { status: 400 })
    const end = start + type.duration_min * 60_000
    // The meeting's own time doesn't count as busy when moving it. A
    // request stays a request; an accepted meeting stays accepted.
    const busy = (await loadBusy(db, page.user_id, start, end)).filter(
      (b) => !(b.start === Date.parse(meeting.starts_at as string) && b.end === Date.parse(meeting.ends_at as string)),
    )
    if (!isSlotAvailable(slotRules(page, type), busy, start, Date.now())) {
      return NextResponse.json({ error: 'That time is not available. Please pick another.' }, { status: 409 })
    }
    const { data, error } = await db
      .from('meetings')
      .update({ starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(), updated_at: new Date().toISOString() })
      .eq('id', meeting.id)
      .select('starts_at, ends_at')
      .single()
    if (error) {
      if (isDoubleBooking(error)) return NextResponse.json({ error: 'That time was just taken.' }, { status: 409 })
      throw error
    }
    const origin = new URL(request.url).origin
    after(() => afterMeetingChange(meeting.id as string, 'rescheduled', { origin }))
    return NextResponse.json({ ok: true, starts_at: data.starts_at, ends_at: data.ends_at })
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
