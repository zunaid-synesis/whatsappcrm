import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanTarget } from '@/lib/leaderboard/core'

// CC13: set a target (admins). Same metric, period and person replaces the old one.
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const input = cleanTarget((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const db = supabaseAdmin()
    if (input.user_id) {
      const { data } = await db.from('profiles').select('user_id').eq('account_id', accountId).eq('user_id', input.user_id).maybeSingle()
      if (!data) return NextResponse.json({ error: 'That person is not in this workspace.' }, { status: 400 })
    }
    let q = db.from('leaderboard_targets').select('id').eq('account_id', accountId).eq('metric', input.metric).eq('period', input.period)
    q = input.user_id ? q.eq('user_id', input.user_id) : q.is('user_id', null)
    const { data: existing } = await q.maybeSingle()
    const row = { account_id: accountId, ...input, updated_at: new Date().toISOString() }
    const { data, error } = existing
      ? await db.from('leaderboard_targets').update(row).eq('id', existing.id).select('id, metric, period, user_id, target').single()
      : await db.from('leaderboard_targets').insert(row).select('id, metric, period, user_id, target').single()
    if (error) throw error
    return NextResponse.json({ target: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
