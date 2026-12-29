import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { can, getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { REVIEW_COLUMNS, type CallReview } from '@/lib/calls/qa'

const UUID = /^[0-9a-f-]{36}$/i

/**
 * QA reviews, newest first (100). Agents get their own ("My scores");
 * people with calls.qa can pass ?agent=<id> or see everyone's.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const qa = can(ctx, 'calls.qa')
    const agent = new URL(request.url).searchParams.get('agent')
    const db = supabaseAdmin()
    let q = db.from('call_reviews').select(REVIEW_COLUMNS).eq('account_id', ctx.accountId)
    if (!qa || agent === 'me') q = q.eq('agent_id', ctx.userId)
    else if (agent && UUID.test(agent)) q = q.eq('agent_id', agent)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(100)
    if (error) throw error
    const reviews = (data ?? []) as CallReview[]
    const callIds = reviews.map((r) => r.call_id)
    const { data: calls } = callIds.length ? await db.from('calls').select('id, started_at, number, duration_seconds, outcome_label, lead_id, contact_id').in('id', callIds) : { data: [] }
    const byId = new Map(((calls ?? []) as { id: string }[]).map((c) => [c.id, c]))
    const sum = reviews.reduce((a, r) => ({ total: a.total + r.total, max: a.max + r.max_total }), { total: 0, max: 0 })
    return NextResponse.json({ reviews: reviews.map((r) => ({ ...r, call: byId.get(r.call_id) ?? null })), average: sum.max ? Math.round((sum.total / sum.max) * 100) : null, qa })
  } catch (err) {
    return toErrorResponse(err)
  }
}
