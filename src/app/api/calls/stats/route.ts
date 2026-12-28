import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { callScopeOf, scopeCalls } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isValidTimeZone, localDate, zonedToUtc } from '@/lib/calendar/tz'
import { callStats, type CallStatRow } from '@/lib/calls/core'

// Calls, connected and interested per agent: ?days=1 (today) | 7 | 30, &tz=
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const { accountId } = ctx
    // CC2: without calls.view_all, only my own numbers.
    const scope = callScopeOf(ctx)
    const p = new URL(request.url).searchParams
    const days = [1, 7, 30].includes(Number(p.get('days'))) ? Number(p.get('days')) : 7
    const tzIn = p.get('tz') ?? 'UTC'
    const tz = isValidTimeZone(tzIn) ? tzIn : 'UTC'
    // Midnight (local) at the start of the period.
    const today = localDate(Date.now(), tz)
    const start = zonedToUtc(today, '00:00', tz) - (days - 1) * 86_400_000
    const rows: CallStatRow[] = []
    for (let from = 0; from < 20_000; from += 1000) {
      const { data, error } = await scopeCalls(
        supabaseAdmin().from('calls').select('user_id, connected, positive, logged_at').eq('account_id', accountId),
        scope,
      )
        .gte('started_at', new Date(start).toISOString())
        .range(from, from + 999)
      if (error) throw error
      rows.push(...((data ?? []) as CallStatRow[]))
      if (!data || data.length < 1000) break
    }
    return NextResponse.json({ days, agents: callStats(rows) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
