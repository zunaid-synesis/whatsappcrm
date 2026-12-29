import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isValidTimeZone, localDate, zonedToUtc } from '@/lib/calendar/tz'
import { activityTiles, cleanTiles, type ActivityCallRow } from '@/lib/calls/activity'
import { loadOutcomes } from '@/lib/calls/server'
import { callScopeOf, scopeCalls } from '@/lib/leads/visibility'

const UUID = /^[0-9a-f-]{36}$/i

/**
 * CC6 tiles: ?days=1|7|30 &tz= &agent=<id>. Per agent and team totals.
 * Without calls.view_all, only my own calls and follow-ups.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const scope = callScopeOf(ctx)
    const p = new URL(request.url).searchParams
    const days = [1, 7, 30].includes(Number(p.get('days'))) ? Number(p.get('days')) : 1
    const tz = isValidTimeZone(p.get('tz')) ? (p.get('tz') as string) : 'UTC'
    const agent = scope.all && p.get('agent') && UUID.test(p.get('agent') as string) ? (p.get('agent') as string) : null
    const start = zonedToUtc(localDate(Date.now(), tz), '00:00', tz) - (days - 1) * 86_400_000
    const db = supabaseAdmin()

    const rows: ActivityCallRow[] = []
    for (let from = 0; from < 30_000; from += 1000) {
      let q = scopeCalls(db.from('calls').select('user_id, outcome, connected, positive, logged_at, follow_up_at, duration_seconds').eq('account_id', ctx.accountId), scope).gte(
        'started_at',
        new Date(start).toISOString(),
      )
      if (agent) q = q.eq('user_id', agent)
      const { data, error } = await q.range(from, from + 999)
      if (error) throw error
      rows.push(...((data ?? []) as ActivityCallRow[]))
      if (!data || data.length < 1000) break
    }

    // Follow-ups due now: open follow-up tasks per person.
    let fq = db.from('tasks').select('assignee_id').eq('account_id', ctx.accountId).eq('status', 'open').eq('source', 'follow_up').lte('due_at', new Date().toISOString()).not('assignee_id', 'is', null)
    if (!scope.all) fq = fq.eq('assignee_id', ctx.userId)
    else if (agent) fq = fq.eq('assignee_id', agent)
    const { data: due } = await fq.limit(10_000)
    const followUpsDue: Record<string, number> = {}
    for (const r of (due ?? []) as { assignee_id: string }[]) followUpsDue[r.assignee_id] = (followUpsDue[r.assignee_id] ?? 0) + 1

    const [outcomes, { data: setting }] = await Promise.all([loadOutcomes(db, ctx.accountId), db.from('account_calling').select('call_tiles').eq('account_id', ctx.accountId).maybeSingle()])
    const result = activityTiles(rows, outcomes, followUpsDue)
    return NextResponse.json({ days, tiles: cleanTiles(setting?.call_tiles), all: scope.all, ...result })
  } catch (err) {
    return toErrorResponse(err)
  }
}
