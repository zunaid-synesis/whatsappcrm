import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { computeSlotGrid } from '@/lib/calendar/slots'
import { loadBusy, loadPublicBookingPage, slotRules } from '@/lib/calendar/server'

const MAX_RANGE_MS = 45 * 24 * 60 * 60 * 1000

// Public: times for one meeting type between ?from= and ?to= (ISO): the free
// ones in `slots`, the taken ones in `busy` (no detail on who or why).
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
  const grid = computeSlotGrid(slotRules(booking.page, type), busy, from, to, Date.now())
  const iso = (ms: number) => new Date(ms).toISOString()
  return NextResponse.json(
    {
      slots: grid.filter((s) => !s.busy).map((s) => iso(s.start)),
      busy: grid.filter((s) => s.busy).map((s) => iso(s.start)),
      duration_min: type.duration_min,
      requires_approval: booking.page.require_approval,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
