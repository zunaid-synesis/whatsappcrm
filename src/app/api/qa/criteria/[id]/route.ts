import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { CRITERION_COLUMNS, cleanCriterionInput } from '@/lib/calls/qa'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const clean = cleanCriterionInput((await request.json().catch(() => null)) as Record<string, unknown> | null, true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    if (!Object.keys(clean.criterion).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    const { data, error } = await supabaseAdmin().from('qa_criteria').update(clean.criterion).eq('id', id).eq('account_id', accountId).select(CRITERION_COLUMNS).maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ criterion: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Past reviews keep their own copy of the criterion's name and score.
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('qa_criteria').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
