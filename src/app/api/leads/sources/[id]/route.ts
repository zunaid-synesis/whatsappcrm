import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { SOURCE_COLUMNS, cleanSheetMapping } from '@/lib/leads/sources/core'
import { cleanRules, loadSource } from '@/lib/leads/sources/rules'

type Ctx = { params: Promise<{ id: string }> }

// Change a source's rules: on/off, name, starting stage, owner, tag, columns.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const db = supabaseAdmin()
    const source = await loadSource(db, accountId, id, SOURCE_COLUMNS)
    if (!source) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const checked = await cleanRules(db, accountId, body)
    if ('error' in checked) return NextResponse.json({ error: checked.error }, { status: 400 })
    const patch: Record<string, unknown> = { ...checked.rules, updated_at: new Date().toISOString() }
    if ('mapping' in body) {
      if (source.kind !== 'google_sheet') return NextResponse.json({ error: 'Only sheets have columns' }, { status: 400 })
      const mapping = cleanSheetMapping(body.mapping)
      if (!mapping) return NextResponse.json({ error: 'Match a Phone or Email column' }, { status: 400 })
      patch.mapping = mapping
    }
    const { data, error } = await db.from('lead_sources').update(patch).eq('id', id).select(SOURCE_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ source: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Remove a source. Its leads stay.
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const db = supabaseAdmin()
    const source = await loadSource(db, accountId, id, 'id')
    if (!source) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await db.from('lead_sources').delete().eq('id', id)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
