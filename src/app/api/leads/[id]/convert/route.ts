import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { LEAD_COLUMNS, leadLabel, type Lead } from '@/lib/leads/core'
import { convertLeadToDeal } from '@/lib/leads/server'
import { canEditLead } from '@/lib/leads/access'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'
import { withPermissions, can } from '@/lib/auth/permissions-server'

const UUID = /^[0-9a-f-]{36}$/i

// Turn a lead into a deal: { pipeline_id, stage_id, title?, value?, currency? }.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { accountId, userId, role } = ctx
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data } = await db.from('leads').select(LEAD_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    const lead = data as Lead | null
    if (!lead || !canSeeLead(leadScopeOf(ctx), lead)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!canEditLead(role, userId, lead.owner_id, can(ctx, 'leads.assign'))) return NextResponse.json({ error: 'This lead belongs to someone else.' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (typeof body?.pipeline_id !== 'string' || !UUID.test(body.pipeline_id) || typeof body.stage_id !== 'string' || !UUID.test(body.stage_id)) {
      return NextResponse.json({ error: 'Pick a pipeline and stage.' }, { status: 400 })
    }
    const value = body.value === undefined || body.value === null || body.value === '' ? lead.value : Number(body.value)
    if (value !== null && (!Number.isFinite(value) || value < 0)) return NextResponse.json({ error: 'Invalid value' }, { status: 400 })
    const { data: acct } = await db.from('accounts').select('default_currency').eq('id', accountId).maybeSingle()
    const currency =
      typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : lead.currency ?? ((acct?.default_currency as string | undefined) || 'USD')
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : `${leadLabel(lead)}${lead.company ? ` · ${lead.company}` : ''}`
    const result = await convertLeadToDeal(db, { accountId, userId, lead, pipelineId: body.pipeline_id, stageId: body.stage_id, title, value, currency })
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: 400 })
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
