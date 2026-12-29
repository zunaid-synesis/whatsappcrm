import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { listConnections, selfSetupAllowed } from '@/lib/phone-connections/server'

// Everyone's softphone connection status, for people with phone.manage_others.
export async function GET() {
  try {
    const ctx = await requirePermission('phone.manage_others')
    const db = supabaseAdmin()
    const [members, selfSetup] = await Promise.all([listConnections(db, ctx.accountId), selfSetupAllowed(db, ctx.accountId)])
    return NextResponse.json({ members, selfSetup })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// { self_setup: boolean } — may people set up their own connection?
export async function PATCH(request: Request) {
  try {
    const ctx = await requirePermission('phone.manage_others')
    const body = (await request.json().catch(() => null)) as { self_setup?: unknown } | null
    if (typeof body?.self_setup !== 'boolean') return NextResponse.json({ error: 'self_setup must be true or false.' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('account_calling')
      .upsert({ account_id: ctx.accountId, self_setup: body.self_setup, updated_by: ctx.userId, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) throw error
    return NextResponse.json({ selfSetup: body.self_setup })
  } catch (err) {
    return toErrorResponse(err)
  }
}
