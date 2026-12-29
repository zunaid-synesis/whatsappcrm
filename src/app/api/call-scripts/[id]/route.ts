import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { SCRIPT_COLUMNS, cleanScriptInput } from '@/lib/scripts/core'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const clean = cleanScriptInput((await request.json().catch(() => null)) as Record<string, unknown> | null, true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    if (!Object.keys(clean.script).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    const db = supabaseAdmin()
    if (clean.script.stage_id) {
      const { data } = await db.from('lead_stages').select('id').eq('id', clean.script.stage_id).eq('account_id', accountId).maybeSingle()
      if (!data) return NextResponse.json({ error: 'Unknown stage.' }, { status: 400 })
    }
    const { data, error } = await db
      .from('call_scripts')
      .update({ ...clean.script, updated_by: userId, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select(SCRIPT_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ script: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('call_scripts').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
