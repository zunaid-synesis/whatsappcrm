import { after, NextResponse } from 'next/server'
import { afterMeetingChange } from '@/lib/calendar/notify'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanMeetingUrl } from '@/lib/calendar/availability'
import { MEETING_COLUMNS, isDoubleBooking } from '@/lib/calendar/server'
import { ACCEPT_ERRORS, checkAccept } from '@/lib/calendar/requests'
import { loadConnections, writeTarget } from '@/lib/calendar/sync'
import type { SupabaseClient } from '@supabase/supabase-js'

const STATUSES = new Set(['scheduled', 'cancelled', 'completed', 'no_show'])

// Update a meeting: status, notes, title, link or time. The host can
// change their own meetings; admins can change anyone's.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { userId, accountId, role } = await requireRole('agent')
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: meeting } = await db
      .from('meetings')
      .select('id, host_user_id, starts_at, ends_at, status, meeting_url')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!meeting) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (meeting.host_user_id !== userId && !hasMinRole(role, 'admin')) {
      return NextResponse.json({ error: 'Only the host or an admin can change this meeting.' }, { status: 403 })
    }

    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const origin = new URL(request.url).origin

    if (b.action === 'accept' || b.action === 'decline') {
      return answerRequest(db, { id, meeting: meeting as RequestRow, body: b, origin })
    }
    if (meeting.status === 'requested' && b.status === 'scheduled') {
      return NextResponse.json({ error: 'Use Accept to confirm a request.' }, { status: 400 })
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (b.status !== undefined) {
      if (typeof b.status !== 'string' || !STATUSES.has(b.status)) return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
      patch.status = b.status
    }
    if (b.notes !== undefined) patch.notes = typeof b.notes === 'string' ? b.notes.slice(0, 4000) || null : null
    if (b.title !== undefined) {
      const t = typeof b.title === 'string' ? b.title.trim().slice(0, 200) : ''
      if (!t) return NextResponse.json({ error: 'Add a title.' }, { status: 400 })
      patch.title = t
    }
    if (b.meeting_url !== undefined) {
      const u = cleanMeetingUrl(b.meeting_url)
      if (u === undefined) return NextResponse.json({ error: 'Meeting link must start with https://' }, { status: 400 })
      patch.meeting_url = u
    }
    if (b.starts_at !== undefined || b.ends_at !== undefined) {
      const s = Date.parse(typeof b.starts_at === 'string' ? b.starts_at : (meeting.starts_at as string))
      const e = Date.parse(typeof b.ends_at === 'string' ? b.ends_at : (meeting.ends_at as string))
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s || e - s > 24 * 3600_000) {
        return NextResponse.json({ error: 'Check the start and end time.' }, { status: 400 })
      }
      patch.starts_at = new Date(s).toISOString()
      patch.ends_at = new Date(e).toISOString()
    }

    const { data, error } = await db.from('meetings').update(patch).eq('id', id).select(MEETING_COLUMNS).single()
    if (error) {
      if (isDoubleBooking(error)) return NextResponse.json({ error: 'The host already has a meeting at that time.' }, { status: 409 })
      throw error
    }
    // Tell the customer when the meeting is cancelled or moved (and the
    // host, if an admin changed it for them).
    const cancelled = patch.status === 'cancelled' && meeting.status !== 'cancelled'
    const moved =
      !cancelled &&
      (data.status === 'scheduled' || data.status === 'requested') &&
      patch.starts_at !== undefined &&
      patch.starts_at !== new Date(meeting.starts_at as string).toISOString()
    if (cancelled || moved) {
      const byHost = meeting.host_user_id === userId
      after(() => afterMeetingChange(id, cancelled ? 'cancelled' : 'rescheduled', { origin, byHost }))
    }
    return NextResponse.json({ meeting: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

interface RequestRow {
  id: string
  host_user_id: string
  starts_at: string
  ends_at: string
  status: string
  meeting_url: string | null
}

/**
 * Accept or decline a demo request. Accept is refused when the time has
 * passed, the customer moved the request since the host opened it
 * (`seen_starts_at`), or there's no way to give a meeting link. Both tell
 * the customer and return whether they were told.
 */
async function answerRequest(
  db: SupabaseClient,
  { id, meeting, body, origin }: { id: string; meeting: RequestRow; body: Record<string, unknown>; origin: string },
) {
  const now = new Date()
  if (body.action === 'decline') {
    if (meeting.status !== 'requested') return NextResponse.json(ACCEPT_ERRORS.not_requested, { status: 409 })
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) || null : null
    const { data, error } = await db
      .from('meetings')
      .update({ status: 'declined', cancel_reason: reason, updated_at: now.toISOString() })
      .eq('id', id)
      .eq('status', 'requested')
      .select(MEETING_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json(ACCEPT_ERRORS.not_requested, { status: 409 })
    const notice = await afterMeetingChange(id, 'declined', { origin, byHost: true, db })
    return NextResponse.json({ meeting: data, notice })
  }

  let typedUrl: string | null = null
  if (body.meeting_url !== undefined && body.meeting_url !== null && body.meeting_url !== '') {
    const u = cleanMeetingUrl(body.meeting_url)
    if (!u) return NextResponse.json({ error: 'Meeting link must start with https://' }, { status: 400 })
    typedUrl = u
  }
  let hasLink = !!typedUrl || !!meeting.meeting_url
  if (!hasLink) {
    const [{ data: page }, conns] = await Promise.all([
      db.from('booking_pages').select('fixed_meeting_url').eq('user_id', meeting.host_user_id).maybeSingle(),
      loadConnections(db, meeting.host_user_id),
    ])
    // A connected Google / Outlook calendar adds a Meet / Teams link when the event is created.
    hasLink = !!page?.fixed_meeting_url || !!writeTarget(conns)
  }
  const seen = typeof body.seen_starts_at === 'string' ? body.seen_starts_at : null
  const check = checkAccept({ status: meeting.status, startsAt: meeting.starts_at, seenStartsAt: seen, now: now.getTime(), hasLink })
  if (!check.ok) {
    const e = ACCEPT_ERRORS[check.reason]
    return NextResponse.json({ error: e.error, reason: check.reason, starts_at: meeting.starts_at }, { status: e.status })
  }

  const patch: Record<string, unknown> = { status: 'scheduled', accepted_at: now.toISOString(), updated_at: now.toISOString() }
  if (typedUrl) patch.meeting_url = typedUrl
  // Only if nothing changed since the check: still a request, same start.
  const { data, error } = await db
    .from('meetings')
    .update(patch)
    .eq('id', id)
    .eq('status', 'requested')
    .eq('starts_at', meeting.starts_at)
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (!data) {
    return NextResponse.json({ error: ACCEPT_ERRORS.moved.error, reason: 'moved' }, { status: 409 })
  }
  // Calendar first (it may create the Meet / Teams link), then the customer's message.
  const notice = await afterMeetingChange(id, 'accepted', { origin, byHost: true, db })
  const { data: fresh } = await db.from('meetings').select(MEETING_COLUMNS).eq('id', id).single()
  return NextResponse.json({ meeting: fresh, notice })
}
