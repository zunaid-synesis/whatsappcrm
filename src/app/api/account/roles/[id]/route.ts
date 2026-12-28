import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanRoleInput } from '@/lib/auth/permissions'
import { deleteRole, RoleError, updateRole } from '@/lib/auth/roles-server'

const UUID = /^[0-9a-f-]{36}$/i

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Role not found.' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanRoleInput(body, true)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    await updateRole(supabaseAdmin(), accountId, id, clean.input)
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof RoleError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Role not found.' }, { status: 404 })
    await deleteRole(supabaseAdmin(), accountId, id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof RoleError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
