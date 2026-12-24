import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { isValidTimeZone } from '@/lib/calendar/tz'
import { getDigest } from '@/lib/calendar/digest'

export const maxDuration = 60

// My meetings for a day (default today) with short AI notes.
// ?tz=Area/City&day=YYYY-MM-DD&refresh=1
export async function GET(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const url = new URL(request.url)
    const tzParam = url.searchParams.get('tz')
    const tz = isValidTimeZone(tzParam) ? tzParam : 'UTC'
    const refresh = url.searchParams.get('refresh') === '1'
    const dayParam = url.searchParams.get('day')
    const day = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) && Number.isFinite(Date.parse(dayParam)) ? dayParam : undefined
    // Every rebuild may call the AI provider: keep it modest.
    const limit = checkRateLimit(`digest:${userId}:${refresh ? 'r' : 'g'}`, { limit: refresh ? 5 : 30, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const digest = await getDigest(supabaseAdmin(), userId, tz, { refresh, day })
    return NextResponse.json({ digest })
  } catch (err) {
    return toErrorResponse(err)
  }
}
