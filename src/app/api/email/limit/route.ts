import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// CC12: admins set how many bulk emails may go out in 24 hours.
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const n = Number(body?.daily_limit)
    if (!Number.isInteger(n) || n < 1 || n > 100_000) return NextResponse.json({ error: 'Pick a whole number from 1 to 100000.' }, { status: 400 })
    const { data, error } = await supabaseAdmin().from('email_config').update({ daily_limit: n }).eq('account_id', accountId).select('daily_limit')
    if (error) throw error
    if (!data?.length) return NextResponse.json({ error: 'Set up email in Settings → Email first.' }, { status: 400 })
    return NextResponse.json({ daily_limit: n })
  } catch (err) {
    return toErrorResponse(err)
  }
}
