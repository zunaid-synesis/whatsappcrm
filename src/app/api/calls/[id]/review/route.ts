import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { can, getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadCall } from '@/lib/calls/access'
import { CRITERION_COLUMNS, REVIEW_COLUMNS, buildReview, type QaCriterion } from '@/lib/calls/qa'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

async function load(id: string) {
  const ctx = await getPermissionContext()
  const db = supabaseAdmin()
  const call = UUID.test(id) ? await loadCall(db, ctx.accountId, id) : null
  return { ctx, db, call }
}

// A call's QA review: people with calls.qa, and the agent who made the call.
export async function GET(_request: Request, { params }: Params) {
  try {
    const { ctx, db, call } = await load((await params).id)
    const qa = can(ctx, 'calls.qa')
    if (!call || !(qa || call.user_id === ctx.userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data } = await db.from('call_reviews').select(REVIEW_COLUMNS).eq('call_id', call.id).eq('account_id', ctx.accountId).maybeSingle()
    return NextResponse.json({ review: data ?? null, canReview: qa })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Score a call (calls.qa). { scores: { <criterion id>: n }, comment }
export async function PUT(request: Request, { params }: Params) {
  try {
    const { ctx, db, call } = await load((await params).id)
    if (!call) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!can(ctx, 'calls.qa')) return NextResponse.json({ error: 'You need the "Listen to recordings and do QA" permission.' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as { scores?: unknown; comment?: unknown } | null
    const { data: criteria } = await db.from('qa_criteria').select(CRITERION_COLUMNS).eq('account_id', ctx.accountId).order('position')
    const built = buildReview((criteria ?? []) as QaCriterion[], body?.scores, body?.comment)
    if ('error' in built) return NextResponse.json({ error: built.error }, { status: 400 })
    const now = new Date().toISOString()
    const { data, error } = await db
      .from('call_reviews')
      .upsert({ account_id: ctx.accountId, call_id: call.id, agent_id: call.user_id, reviewer_id: ctx.userId, ...built, updated_at: now }, { onConflict: 'call_id' })
      .select(REVIEW_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ review: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { ctx, db, call } = await load((await params).id)
    if (!call) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!can(ctx, 'calls.qa')) return NextResponse.json({ error: 'Not allowed' }, { status: 403 })
    const { error } = await db.from('call_reviews').delete().eq('call_id', call.id).eq('account_id', ctx.accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
