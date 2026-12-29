import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { can, getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanConnectionInput, statusOf } from '@/lib/phone-connections/core'
import { assertCanManage, loadConnection, removeConnection, saveConnection, selfSetupAllowed } from '@/lib/phone-connections/server'
import { connectionErrorResponse } from '../_shared'

// My own softphone connection. The key is never sent back, only whether one is saved.
export async function GET() {
  try {
    const ctx = await getPermissionContext()
    const db = supabaseAdmin()
    const [row, selfSetup] = await Promise.all([loadConnection(db, ctx.accountId, ctx.userId), selfSetupAllowed(db, ctx.accountId)])
    const manager = can(ctx, 'phone.manage_others')
    return NextResponse.json({ connection: statusOf(ctx.userId, row), selfSetup, canEdit: manager || selfSetup, canManageOthers: manager })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const db = supabaseAdmin()
    await assertCanManage(db, ctx, ctx.userId)
    const clean = cleanConnectionInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    return NextResponse.json({ connection: await saveConnection(db, ctx.accountId, ctx.userId, ctx.userId, clean.input) })
  } catch (err) {
    return connectionErrorResponse(err) ?? toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const ctx = await getPermissionContext()
    const db = supabaseAdmin()
    await assertCanManage(db, ctx, ctx.userId)
    await removeConnection(db, ctx.accountId, ctx.userId)
    return NextResponse.json({ connection: statusOf(ctx.userId, null) })
  } catch (err) {
    return connectionErrorResponse(err) ?? toErrorResponse(err)
  }
}
