import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { CALL_COLUMNS, loadOutcomes, logCall, type CallRow } from '@/lib/calls/server'
import { chooseReason, type ChosenReason } from '@/lib/leads/reasons-server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The after-call card: { outcome: key | null, note, follow_up_at
 * (ISO | null; leave out to keep the lead's), stage_id }. Only the
 * person who made the call (or an admin) can log it.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: call } = await db.from('calls').select(CALL_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!call) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (call.user_id !== userId && !hasMinRole(role, 'admin')) return NextResponse.json({ error: 'Only the caller can log this call' }, { status: 403 })

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    let outcome = null
    if (body.outcome !== null && body.outcome !== undefined) {
      outcome = (await loadOutcomes(db, accountId)).find((o) => o.key === body.outcome) ?? null
      if (!outcome) return NextResponse.json({ error: 'Unknown outcome' }, { status: 400 })
    }
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 5000) : null
    let followUpAt: string | null | undefined
    if ('follow_up_at' in body) {
      if (body.follow_up_at === null || body.follow_up_at === '') followUpAt = null
      else if (typeof body.follow_up_at === 'string' && Number.isFinite(Date.parse(body.follow_up_at))) followUpAt = new Date(body.follow_up_at).toISOString()
      else return NextResponse.json({ error: 'Invalid follow-up date' }, { status: 400 })
    }
    const stageId = typeof body.stage_id === 'string' && UUID.test(body.stage_id) ? body.stage_id : undefined
    // CC3: moving the lead from the after-call card needs its reason too.
    let reason: ChosenReason | undefined
    if (stageId && call.lead_id) {
      const { data: lead } = await db.from('leads').select('stage_id').eq('id', call.lead_id).eq('account_id', accountId).maybeSingle()
      if (lead && lead.stage_id !== stageId) {
        const chosen = await chooseReason(db, accountId, stageId, body)
        if ('error' in chosen) return NextResponse.json({ error: chosen.error, code: chosen.code }, { status: 400 })
        reason = chosen
      }
    }
    const saved = await logCall(db, call as CallRow, userId, { outcome, note, followUpAt, stageId, reason })
    return NextResponse.json({ call: saved })
  } catch (err) {
    return toErrorResponse(err)
  }
}
