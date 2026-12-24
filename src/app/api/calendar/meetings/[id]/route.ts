import { after, NextResponse } from 'next/server'
import { afterMeetingChange } from '@/lib/calendar/notify'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanMeetingUrl } from '@/lib/calendar/availability'
import { MEETING_COLUMNS, isDoubleBooking } from '@/lib/calendar/server'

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
      .select('id, host_user_id, starts_at, ends_at, status')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!meeting) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (meeting.host_user_id !== userId && !hasMinRole(role, 'admin')) {
      return NextResponse.json({ error: 'Only the host or an admin can change this meeting.' }, { status: 403 })
    }

    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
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
      data.status === 'scheduled' &&
      patch.starts_at !== undefined &&
      patch.starts_at !== new Date(meeting.starts_at as string).toISOString()
    if (cancelled || moved) {
      const origin = new URL(request.url).origin
      const byHost = meeting.host_user_id === userId
      after(() => afterMeetingChange(id, cancelled ? 'cancelled' : 'rescheduled', { origin, byHost }))
    }
    return NextResponse.json({ meeting: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
