import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanIncentive } from '@/lib/leaderboard/core'

const COLUMNS = 'id, title, description, metric, period, active, position'

// CC13: all incentive rules, including paused ones (admins).
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin().from('leaderboard_incentives').select(COLUMNS).eq('account_id', accountId).order('position').order('created_at')
    if (error) throw error
    return NextResponse.json({ incentives: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const input = cleanIncentive((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const db = supabaseAdmin()
    const { count } = await db.from('leaderboard_incentives').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= 20) return NextResponse.json({ error: 'At most 20 incentives.' }, { status: 400 })
    const { data, error } = await db.from('leaderboard_incentives').insert({ account_id: accountId, created_by: userId, position: count ?? 0, ...input }).select(COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ incentive: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
