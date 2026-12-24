import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { afterMeetingChange } from '@/lib/calendar/notify'
import { loadConnections, reconcileMirrored, syncConnectionBusy } from '@/lib/calendar/sync'
import { pullCalendly } from '@/lib/calendar/sync/calendly'

export const maxDuration = 60

// "Sync now": refresh all my linked calendars.
export async function POST() {
  try {
    const { userId } = await getCurrentAccount()
    const limit = checkRateLimit(`cal-sync:${userId}`, { limit: 6, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const conns = await loadConnections(db, userId)
    const results = await Promise.allSettled(
      conns.map(async (c) => {
        if (c.provider === 'calendly') {
          for (const ch of await pullCalendly(db, c)) await afterMeetingChange(ch.id, ch.change, { skipCalendar: true })
        } else if (c.check_busy) {
          await syncConnectionBusy(db, c)
        }
      }),
    )
    if (conns.some((c) => c.provider === 'google' || c.provider === 'microsoft')) {
      for (const ch of await reconcileMirrored(db, userId)) {
        await afterMeetingChange(ch.id, ch.change, { skipCalendar: true, byHost: true })
      }
    }
    return NextResponse.json({ ok: true, failed: results.filter((r) => r.status === 'rejected').length })
  } catch (err) {
    return toErrorResponse(err)
  }
}
