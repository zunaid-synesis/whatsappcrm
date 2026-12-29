import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isValidTimeZone } from '@/lib/calendar/tz'
import { isMetric, isPeriod } from '@/lib/leaderboard/core'
import { loadBoard } from '@/lib/leaderboard/server'

// CC13: the team leaderboard. ?period=day|week|month &metric=won|value|calls|connected|win_rate &tz=
// Needs "View leaderboard" (agents have it by default): names and counts only, no lead details.
export async function GET(request: Request) {
  try {
    const { accountId, userId } = await requirePermission('leaderboard.view')
    const p = new URL(request.url).searchParams
    const period = isPeriod(p.get('period')) ? (p.get('period') as 'day') : 'month'
    const metric = isMetric(p.get('metric')) ? (p.get('metric') as 'won') : 'won'
    const tzIn = p.get('tz') ?? 'UTC'
    const board = await loadBoard(supabaseAdmin(), accountId, period, metric, isValidTimeZone(tzIn) ? tzIn : 'UTC')
    return NextResponse.json({ ...board, me: userId })
  } catch (err) {
    return toErrorResponse(err)
  }
}
