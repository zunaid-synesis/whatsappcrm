import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { cleanIncentive } from '@/lib/leaderboard/core'

type Params = { params: Promise<{ id: string }> }
const COLUMNS = 'id, title, description, metric, period, active, position'

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const input = cleanIncentive((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const { data, error } = await supabaseAdmin().from('leaderboard_incentives').update(input).eq('id', id).eq('account_id', accountId).select(COLUMNS).maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ incentive: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('leaderboard_incentives').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
