import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { MAX_REASONS, REASON_COLUMNS, cleanReasonInput } from '@/lib/leads/reasons'
import { loadReasons, reasonRequired } from '@/lib/leads/reasons-server'
import { loadStages } from '@/lib/leads/server'

// CC3: stage-change reasons and whether one is required.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [reasons, required] = await Promise.all([loadReasons(db, accountId), reasonRequired(db, accountId)])
    return NextResponse.json({ reasons, required })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const stages = await loadStages(db, accountId)
    const clean = cleanReasonInput(body, new Set(stages.map((s) => s.id)))
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const existing = await loadReasons(db, accountId)
    if (existing.length >= MAX_REASONS) return NextResponse.json({ error: `Up to ${MAX_REASONS} reasons.` }, { status: 400 })
    const position = Math.max(-1, ...existing.filter((r) => r.stage_id === (clean.reason.stage_id ?? null)).map((r) => r.position)) + 1
    const { data, error } = await db.from('lead_stage_reasons').insert({ account_id: accountId, ...clean.reason, position }).select(REASON_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ reason: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// { required: boolean }
export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { required?: unknown } | null
    if (typeof body?.required !== 'boolean') return NextResponse.json({ error: 'required must be true or false.' }, { status: 400 })
    const { error } = await supabaseAdmin().from('accounts').update({ stage_reason_required: body.required }).eq('id', accountId)
    if (error) throw error
    return NextResponse.json({ required: body.required })
  } catch (err) {
    return toErrorResponse(err)
  }
}
