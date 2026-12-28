import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanFieldInput } from '@/lib/data-sources/core'
import { loadFields, recomputeAccount, refreshProfilesSoon } from '@/lib/data-sources/server'

const UUID = /^[0-9a-f-]{36}$/i

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const clean = cleanFieldInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const fields = await loadFields(db, accountId)
    const before = fields.find((f) => f.id === id)
    if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await db.from('activity_fields').update({ ...clean.field, updated_at: new Date().toISOString() }).eq('id', id).eq('account_id', accountId)
    if (error) throw error
    if (clean.field.event_name && clean.field.event_name !== before.event_name && !fields.some((f) => f.id !== id && f.event_name === clean.field.event_name)) {
      await db.from('data_sources').update({ events_cursor: null, next_sync_at: new Date().toISOString() }).eq('account_id', accountId).eq('kind', 'mixpanel')
    }
    if (clean.field.kind === 'profile_property') await refreshProfilesSoon(db, accountId)
    after(() => recomputeAccount(supabaseAdmin(), accountId).catch((e) => console.error('[fields] recompute failed', e)))
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await supabaseAdmin().from('activity_fields').delete().eq('id', id).eq('account_id', accountId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
