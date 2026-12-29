import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { resultFromBody } from '@/lib/filters/request'
import { sortRows, type SortKey } from '@/lib/filters/server'

const PAGE = 100
const QUEUE_MAX = 200
const SORTS: SortKey[] = ['created', 'activity', 'follow_up', 'name', 'calls', 'last_call']

// CC8: run a filter. Returns one page of matching leads (only leads the caller may see).
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('leads.filter')
    const limit = checkRateLimit(`filter-run:${ctx.userId}`, { limit: 120, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const out = await resultFromBody(supabaseAdmin(), ctx, body)
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })
    const sort = SORTS.includes(body?.sort as SortKey) ? (body?.sort as SortKey) : 'created'
    const rows = sortRows(out.result.rows, sort)
    const offset = Math.max(0, Math.min(Number(body?.offset) || 0, rows.length))
    const page = rows.slice(offset, offset + PAGE).map((r) => ({
      id: r.id,
      contact_id: r.contact_id,
      name: r.name,
      phone: r.phone,
      email: r.email,
      company: r.company,
      stage_id: r.stage,
      owner_id: r.owner,
      source: r.source,
      value: r.value,
      currency: r.currency,
      follow_up_at: r.follow_up_at,
      last_activity_at: r.last_activity_at,
      created_at: r.created_at,
    }))
    // "Call these": the first callable leads, in this order.
    const queue =
      body?.queue === true
        ? rows
            .filter((r) => r.contact_id && r.phone)
            .slice(0, QUEUE_MAX)
            .map((r) => ({ id: r.id, contact_id: r.contact_id as string, name: r.name, phone: r.phone as string, company: r.company }))
        : undefined
    return NextResponse.json({
      leads: page,
      total: rows.length,
      scanned: out.result.scanned,
      truncated: out.result.truncated,
      next: offset + PAGE < rows.length ? offset + PAGE : null,
      queue,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
