import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { REASON_COLUMNS, cleanReasonInput } from '@/lib/leads/reasons'
import { loadStages } from '@/lib/leads/server'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

// Rename, move to another stage, or switch a reason on/off. { label?, stage_id?, enabled?, position? }
export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const stages = await loadStages(db, accountId)
    const clean = cleanReasonInput(body, new Set(stages.map((s) => s.id)), true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const patch: Record<string, unknown> = { ...clean.reason }
    if (body && 'position' in body) {
      const pos = Number(body.position)
      if (!Number.isInteger(pos) || pos < 0 || pos > 10_000) return NextResponse.json({ error: 'Invalid position.' }, { status: 400 })
      patch.position = pos
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    const { data, error } = await db.from('lead_stage_reasons').update(patch).eq('id', id).eq('account_id', accountId).select(REASON_COLUMNS).maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ reason: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Past history keeps the reason's label; only the list loses it.
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('lead_stage_reasons').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
