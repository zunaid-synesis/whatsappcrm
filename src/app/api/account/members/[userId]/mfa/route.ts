import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

type Ctx = { params: Promise<{ userId: string }> }

async function target(accountId: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return null
  const { data } = await supabaseAdmin().from('profiles').select('user_id, account_role').eq('user_id', userId).eq('account_id', accountId).maybeSingle()
  return data as { user_id: string; account_role: string } | null
}

// GET — how many second-step methods a teammate has (admins only).
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const ctx = await requireRole('admin')
    const m = await target(ctx.accountId, (await params).userId)
    if (!m) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data, error } = await supabaseAdmin().auth.admin.mfa.listFactors({ userId: m.user_id })
    if (error) throw error
    return NextResponse.json({ methods: (data?.factors ?? []).filter((f) => f.status === 'verified').length })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// DELETE — reset a teammate's two-step sign-in (lost phone). They sign in
// with their password next time and can set it up again. Only the owner
// can reset another admin or the owner.
export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`admin:resetMfa:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const m = await target(ctx.accountId, (await params).userId)
    if (!m) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (m.user_id === ctx.userId) return NextResponse.json({ error: 'Change your own methods in Login & security.' }, { status: 400 })
    if ((m.account_role === 'owner' || m.account_role === 'admin') && ctx.role !== 'owner') {
      return NextResponse.json({ error: 'Only the owner can reset an admin.' }, { status: 403 })
    }
    const admin = supabaseAdmin().auth.admin
    const { data, error } = await admin.mfa.listFactors({ userId: m.user_id })
    if (error) throw error
    for (const f of data?.factors ?? []) {
      const { error: delErr } = await admin.mfa.deleteFactor({ id: f.id, userId: m.user_id })
      if (delErr) throw delErr
    }
    return NextResponse.json({ removed: data?.factors?.length ?? 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
