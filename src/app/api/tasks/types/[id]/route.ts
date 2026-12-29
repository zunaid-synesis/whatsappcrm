import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { TYPE_COLUMNS, cleanTypeInput } from '@/lib/tasks/core'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const clean = cleanTypeInput((await request.json().catch(() => null)) as Record<string, unknown> | null, true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    if (!Object.keys(clean.type).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: current } = await db.from('task_types').select('system_key').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (current.system_key === 'follow_up' && clean.type.enabled === false) return NextResponse.json({ error: 'The follow-up type is used for lead follow-ups and stays on.' }, { status: 400 })
    const { data, error } = await db.from('task_types').update(clean.type).eq('id', id).eq('account_id', accountId).select(TYPE_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ type: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Tasks of a deleted type keep their description; their type shows as none.
export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: current } = await db.from('task_types').select('system_key').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!current) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (current.system_key) return NextResponse.json({ error: 'The follow-up type is used for lead follow-ups and can be renamed but not deleted.' }, { status: 400 })
    const { error } = await db.from('task_types').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
