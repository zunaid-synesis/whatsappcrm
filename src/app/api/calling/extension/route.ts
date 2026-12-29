import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanConnectionInput } from '@/lib/phone-connections/core'
import { assertCanManage, ConnectionError, saveConnection } from '@/lib/phone-connections/server'

// Older endpoint: the caller's own extension. It now saves the user id on
// their softphone connection (which also keeps profiles.phone_extension).
export async function PUT(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const body = (await request.json().catch(() => null)) as { extension?: unknown } | null
    const clean = cleanConnectionInput({ external_user_id: body?.extension ?? null })
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const db = supabaseAdmin()
    await assertCanManage(db, ctx, ctx.userId)
    const saved = await saveConnection(db, ctx.accountId, ctx.userId, ctx.userId, clean.input)
    return NextResponse.json({ extension: saved.external_user_id })
  } catch (err) {
    if (err instanceof ConnectionError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
