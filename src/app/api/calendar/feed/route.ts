import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { getFeedToken } from '@/lib/calendar/feed'
import { siteOrigin } from '@/lib/calendar/notify'

function links(request: Request, token: string) {
  const https = `${siteOrigin(new URL(request.url).origin)}/api/calendar/feed/${token}.ics`
  return { url: https, webcal: https.replace(/^https?:\/\//, 'webcal://') }
}

// My private subscribe link (made on first use).
export async function GET(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    return NextResponse.json(links(request, await getFeedToken(supabaseAdmin(), userId)))
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Make a new link; the old one stops working.
export async function POST(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const limit = checkRateLimit(`cal-feed-rotate:${userId}`, { limit: 5, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    return NextResponse.json(links(request, await getFeedToken(supabaseAdmin(), userId, true)))
  } catch (err) {
    return toErrorResponse(err)
  }
}
