import { after, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { afterMeetingChange } from '@/lib/calendar/notify'
import { toBooking, upsertCalendlyMeeting, verifyCalendlySignature } from '@/lib/calendar/sync/calendly'

// Calendly webhook for one member's connection (signed with its own key).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const limit = checkRateLimit(`calendly-hook:${getClientIp(request)}`, { limit: 120, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await request.text()
  if (body.length > 256 * 1024) return NextResponse.json({ error: 'Too large' }, { status: 413 })

  const db = supabaseAdmin()
  const { data: conn } = await db
    .from('calendar_connections')
    .select('id, user_id, webhook_key_enc')
    .eq('id', id)
    .eq('provider', 'calendly')
    .maybeSingle()
  if (!conn?.webhook_key_enc) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  let key: string
  try {
    key = decrypt(conn.webhook_key_enc as string)
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  if (!verifyCalendlySignature(request.headers.get('calendly-webhook-signature'), body, key)) {
    return NextResponse.json({ error: 'Bad signature' }, { status: 401 })
  }

  const msg = JSON.parse(body) as { event?: string; payload?: Record<string, unknown> }
  if (msg.event !== 'invitee.created' && msg.event !== 'invitee.canceled') return NextResponse.json({ ok: true })
  const payload = msg.payload ?? {}
  const booking = toBooking((payload.scheduled_event ?? {}) as Record<string, unknown>, payload)
  if (!booking) return NextResponse.json({ ok: true })
  if (msg.event === 'invitee.canceled') booking.status = 'canceled'
  const r = await upsertCalendlyMeeting(db, { user_id: conn.user_id as string }, booking)
  if (r) after(() => afterMeetingChange(r.id, r.change, { skipCalendar: true }))
  return NextResponse.json({ ok: true })
}
