import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { buildFeedForToken } from '@/lib/calendar/feed'

// Public (with the member's secret token): their meetings as an ICS
// feed, for subscribing in Windows / Mac / phone calendar apps.
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const limit = checkRateLimit(`cal-feed:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token: raw } = await params
  const token = raw.replace(/\.ics$/i, '')
  const body = await buildFeedForToken(supabaseAdmin(), token)
  if (!body) return new Response('Not found', { status: 404 })
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="meetings.ics"',
      'Cache-Control': 'private, max-age=300',
      'X-Robots-Tag': 'noindex',
    },
  })
}
