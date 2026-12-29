import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanConnectionInput, statusOf } from '@/lib/phone-connections/core'
import { assertCanManage, removeConnection, saveConnection } from '@/lib/phone-connections/server'
import { connectionErrorResponse } from '../../_shared'

const UUID = /^[0-9a-f-]{36}$/i
type Params = { params: Promise<{ userId: string }> }

// Set up or change someone's softphone connection (phone.manage_others).
export async function PUT(request: Request, { params }: Params) {
  try {
    const ctx = await getPermissionContext()
    const { userId } = await params
    if (!UUID.test(userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    await assertCanManage(db, ctx, userId)
    const clean = cleanConnectionInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    return NextResponse.json({ connection: await saveConnection(db, ctx.accountId, userId, ctx.userId, clean.input) })
  } catch (err) {
    return connectionErrorResponse(err) ?? toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const ctx = await getPermissionContext()
    const { userId } = await params
    if (!UUID.test(userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    await assertCanManage(db, ctx, userId)
    await removeConnection(db, ctx.accountId, userId)
    return NextResponse.json({ connection: statusOf(userId, null) })
  } catch (err) {
    return connectionErrorResponse(err) ?? toErrorResponse(err)
  }
}
