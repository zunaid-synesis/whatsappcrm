import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { leadActivity } from '@/lib/data-sources/server'

const UUID = /^[0-9a-f-]{36}$/i

// A lead's app activity fields (Mixpanel / webhook).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getPermissionContext()
    const { accountId } = ctx
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: lead } = await db.from('leads').select('id, owner_id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!lead || !canSeeLead(leadScopeOf(ctx), { owner_id: (lead.owner_id as string | null) ?? null })) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(await leadActivity(db, accountId, id))
  } catch (err) {
    return toErrorResponse(err)
  }
}
