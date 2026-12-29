import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission, type PermissionContext } from '@/lib/auth/permissions-server'
import { hasMinRole } from '@/lib/auth/roles'
import { SAVED_FILTER_COLUMNS, cleanSavedInput, isUuid } from '@/lib/filters/core'
import { activityKinds } from '@/lib/filters/server'

type Params = { params: Promise<{ id: string }> }

/** Owners change their own filters; admins may also tidy shared ones. */
async function editable(ctx: PermissionContext, id: string) {
  if (!isUuid(id)) return null
  const { data } = await supabaseAdmin().from('saved_filters').select('id, owner_id, shared').eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
  if (!data) return null
  return data.owner_id === ctx.userId || (data.shared && hasMinRole(ctx.role, 'admin')) ? data : null
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission('leads.filter')
    const { id } = await params
    if (!(await editable(ctx, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanSavedInput(body, await activityKinds(db, ctx.accountId), true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const { data, error } = await db
      .from('saved_filters')
      .update({ ...clean.input, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select(SAVED_FILTER_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ filter: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission('leads.filter')
    const { id } = await params
    if (!(await editable(ctx, id))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('saved_filters').delete().eq('id', id).eq('account_id', ctx.accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
