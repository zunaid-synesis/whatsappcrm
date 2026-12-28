import { after, NextResponse } from 'next/server'
import { afterMeetingChange } from '@/lib/calendar/notify'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanMeetingUrl } from '@/lib/calendar/availability'
import { MEETING_COLUMNS, isDoubleBooking } from '@/lib/calendar/server'
import { loadExternalBusy } from '@/lib/calendar/sync'

const MAX_RANGE_MS = 100 * 24 * 60 * 60 * 1000
const UUID = /^[0-9a-f-]{36}$/i

// Meetings in the caller's workspace: ?from&to (ISO) and ?scope=mine|team,
// or ?contact_id= for one contact's meetings, or ?requested=1 for demo
// requests still waiting for an answer (admins see everyone's).
export async function GET(request: Request) {
  try {
    const { userId, accountId, role } = await getCurrentAccount()
    const url = new URL(request.url)
    const db = supabaseAdmin()
    let q = db.from('meetings').select(MEETING_COLUMNS).eq('account_id', accountId).order('starts_at')

    const contactId = url.searchParams.get('contact_id')
    const requested = url.searchParams.get('requested') === '1'
    if (requested) {
      q = q.eq('status', 'requested').gt('ends_at', new Date().toISOString()).limit(100)
      if (!hasMinRole(role, 'admin')) q = q.eq('host_user_id', userId)
    } else if (contactId) {
      if (!UUID.test(contactId)) return NextResponse.json({ error: 'Invalid contact' }, { status: 400 })
      q = q.eq('contact_id', contactId).limit(50)
    } else {
      const from = Date.parse(url.searchParams.get('from') ?? '')
      const to = Date.parse(url.searchParams.get('to') ?? '')
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_RANGE_MS) {
        return NextResponse.json({ error: 'from and to are required' }, { status: 400 })
      }
      q = q.lt('starts_at', new Date(to).toISOString()).gt('ends_at', new Date(from).toISOString())
      const host = url.searchParams.get('host')
      if (url.searchParams.get('scope') !== 'team') q = q.eq('host_user_id', userId)
      else if (host && UUID.test(host)) q = q.eq('host_user_id', host)
    }

    const [{ data: meetings, error }, { data: members }] = await Promise.all([
      q,
      db.from('profiles').select('user_id, full_name, email').eq('account_id', accountId),
    ])
    if (error) throw error
    // For one contact (chat panels): what was sent about each meeting.
    let notices: Record<string, { kind: string; status: string; channel: string | null; detail: string | null; created_at: string }[]> | undefined
    if ((contactId || requested) && meetings?.length) {
      const { data: rows } = await db
        .from('meeting_notices')
        .select('meeting_id, kind, status, channel, detail, created_at')
        .eq('account_id', accountId)
        .in('meeting_id', meetings.map((m) => (m as { id: string }).id))
        .order('created_at')
      notices = {}
      for (const r of rows ?? []) {
        const { meeting_id, ...rest } = r as { meeting_id: string; kind: string; status: string; channel: string | null; detail: string | null; created_at: string }
        ;(notices[meeting_id] ??= []).push(rest)
      }
    }
    // My own linked-calendar busy times (Google, Outlook, iCal), shown as
    // grey blocks; never other people's.
    let busy: { start: string; end: string; title: string | null }[] | undefined
    if (!contactId && !requested && url.searchParams.get('scope') !== 'team') {
      const from = Date.parse(url.searchParams.get('from') ?? '')
      const to = Date.parse(url.searchParams.get('to') ?? '')
      busy = (await loadExternalBusy(db, userId, from, to).catch(() => [])).map((b) => ({
        start: new Date(b.start).toISOString(),
        end: new Date(b.end).toISOString(),
        title: b.title,
      }))
    }
    return NextResponse.json({
      busy,
      notices,
      meetings: meetings ?? [],
      hosts: (members ?? []).map((m) => ({ id: m.user_id as string, name: (m.full_name as string | null) || (m.email as string) })),
      me: userId,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Add a meeting by hand.
export async function POST(request: Request) {
  try {
    const { userId, accountId } = await requireRole('agent')
    const limit = checkRateLimit(`meetings:${userId}`, { limit: 60, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)

    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const title = typeof b?.title === 'string' ? b.title.trim().slice(0, 200) : ''
    const start = Date.parse(typeof b?.starts_at === 'string' ? b.starts_at : '')
    const end = Date.parse(typeof b?.ends_at === 'string' ? b.ends_at : '')
    if (!title) return NextResponse.json({ error: 'Add a title.' }, { status: 400 })
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 24 * 3600_000) {
      return NextResponse.json({ error: 'Check the start and end time.' }, { status: 400 })
    }
    const meetingUrl = cleanMeetingUrl(b?.meeting_url)
    if (meetingUrl === undefined) return NextResponse.json({ error: 'Meeting link must start with https://' }, { status: 400 })

    const db = supabaseAdmin()
    let contactId: string | null = null
    if (typeof b?.contact_id === 'string' && UUID.test(b.contact_id)) {
      const { data: c } = await db.from('contacts').select('id').eq('id', b.contact_id).eq('account_id', accountId).maybeSingle()
      if (!c) return NextResponse.json({ error: 'Contact not found' }, { status: 404 })
      contactId = c.id as string
    }
    const { data, error } = await db
      .from('meetings')
      .insert({
        account_id: accountId,
        host_user_id: userId,
        contact_id: contactId,
        title,
        starts_at: new Date(start).toISOString(),
        ends_at: new Date(end).toISOString(),
        meeting_url: meetingUrl,
        notes: typeof b?.notes === 'string' ? b.notes.slice(0, 4000) || null : null,
        source: 'manual',
        created_by: userId,
      })
      .select(MEETING_COLUMNS)
      .single()
    if (error) {
      if (isDoubleBooking(error)) return NextResponse.json({ error: 'You already have a meeting at that time.' }, { status: 409 })
      throw error
    }
    // Mirror into the host's Google / Outlook calendar.
    const newId = (data as { id: string }).id
    after(() => afterMeetingChange(newId, 'booked', { byHost: true, origin: new URL(request.url).origin }))
    return NextResponse.json({ meeting: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
