import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { loadStages } from '@/lib/leads/server'
import { csvCell } from '@/lib/filters/core'
import { resultFromBody } from '@/lib/filters/request'
import { sortRows } from '@/lib/filters/server'

// CC8: matching (or picked) leads as a CSV file. Needs "Export leads".
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('leads.export')
    const limit = checkRateLimit(`filter-export:${ctx.userId}`, { limit: 10, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const db = supabaseAdmin()
    const out = await resultFromBody(db, ctx, body)
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })
    const [stages, members] = await Promise.all([loadStages(db, ctx.accountId), db.from('profiles').select('user_id, full_name').eq('account_id', ctx.accountId)])
    const stage = new Map(stages.map((s) => [s.id, s.name]))
    const who = new Map((members.data ?? []).map((m: { user_id: string; full_name: string | null }) => [m.user_id, m.full_name ?? '']))
    const head = ['name', 'phone', 'email', 'company', 'stage', 'owner', 'source', 'source_detail', 'value', 'currency', 'follow_up_at', 'last_activity_at', 'created_at']
    const lines = [head.join(',')]
    for (const r of sortRows(out.result.rows, 'created')) {
      lines.push(
        [r.name, r.phone, r.email, r.company, stage.get(r.stage) ?? '', r.owner ? who.get(r.owner) ?? '' : '', r.source, r.source_detail, r.value, r.currency, r.follow_up_at, r.last_activity_at, r.created_at]
          .map(csvCell)
          .join(','),
      )
    }
    const date = new Date().toISOString().slice(0, 10)
    return new NextResponse('\uFEFF' + lines.join('\r\n') + '\r\n', {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="leads-${date}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
