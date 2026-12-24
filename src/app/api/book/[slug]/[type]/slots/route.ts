import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { computeSlots } from '@/lib/calendar/slots'
import { loadBusy, loadPublicBookingPage, slotRules } from '@/lib/calendar/server'

const MAX_RANGE_MS = 45 * 24 * 60 * 60 * 1000

// Public: free times for one meeting type between ?from= and ?to= (ISO).
export async function GET(request: Request, { params }: { params: Promise<{ slug: string; type: string }> }) {
  const limit = checkRateLimit(`book-slots:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const { slug, type: typeSlug } = await params
  const url = new URL(request.url)
  const from = Date.parse(url.searchParams.get('from') ?? '')
  const to = Date.parse(url.searchParams.get('to') ?? '')
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_RANGE_MS) {
    return NextResponse.json({ error: 'from and to are required (at most 45 days apart)' }, { status: 400 })
  }

  const db = supabaseAdmin()
  const booking = await loadPublicBookingPage(db, slug)
  const type = booking?.types.find((t) => t.slug === typeSlug)
  if (!booking || !type) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const busy = await loadBusy(db, booking.page.user_id, from, to)
  const slots = computeSlots(slotRules(booking.page, type), busy, from, to, Date.now())
  return NextResponse.json(
    { slots: slots.map((s) => new Date(s).toISOString()), duration_min: type.duration_min },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
