import { after, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { createBooking, validateGuest } from '@/lib/calendar/booking'
import { loadPublicBookingPage, resolveLinkedGuest } from '@/lib/calendar/server'
import { afterMeetingChange } from '@/lib/calendar/notify'

// Public: book a time. No login; rate-limited per IP; a hidden
// "website" field catches simple bots.
export async function POST(request: Request, { params }: { params: Promise<{ slug: string; type: string }> }) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`book:${ip}`, { limit: 5, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const { slug, type: typeSlug } = await params
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  if (typeof body.website === 'string' && body.website.trim()) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const booking = await loadPublicBookingPage(db, slug)
  const type = booking?.types.find((t) => t.slug === typeSlug)
  if (!booking || !type) return NextResponse.json({ error: 'This booking page is not available.' }, { status: 404 })

  const start = Date.parse(typeof body.start === 'string' ? body.start : '')
  if (!Number.isFinite(start)) return NextResponse.json({ error: 'Pick a time.' }, { status: 400 })
  const guest = validateGuest(body, type)
  if (!guest.ok) return NextResponse.json({ error: guest.error }, { status: 400 })

  // A personal link from a chat ties the booking to that contact and chat.
  const linked = body.link ? await resolveLinkedGuest(db, booking.host.account_id, body.link) : null
  const result = await createBooking(db, booking, type, start, guest.value, {
    contactId: linked?.contactId ?? null,
    conversationId: linked?.conversationId ?? null,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  const meetingId = result.meeting.id
  const origin = new URL(request.url).origin
  const event = result.meeting.status === 'requested' ? 'requested' : 'booked'
  after(() => afterMeetingChange(meetingId, event, { origin }))
  return NextResponse.json({ meeting: result.meeting, manageToken: result.manageToken }, { status: 201 })
}
