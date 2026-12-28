import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { LEAD_COLUMNS } from '@/lib/leads/core'
import { logLeadEvent } from '@/lib/leads/server'
import { withPermissions } from '@/lib/auth/permissions-server'
import { leadScopeOf } from '@/lib/leads/visibility'

// Take a lead from the pool. Only succeeds while nobody else has it.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { accountId, userId } = ctx
    if (!leadScopeOf(ctx).all) return NextResponse.json({ error: 'Leads are handed out by your team lead.' }, { status: 403 })
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const now = new Date().toISOString()
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('leads')
      .update({ owner_id: userId, claimed_at: now, updated_at: now })
      .eq('id', id)
      .eq('account_id', accountId)
      .is('owner_id', null)
      .select(LEAD_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Someone else already took this lead.' }, { status: 409 })
    await logLeadEvent(db, { leadId: id, accountId, userId, kind: 'owner', from: null, to: userId })
    return NextResponse.json({ lead: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
