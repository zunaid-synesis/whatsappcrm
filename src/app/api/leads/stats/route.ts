import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// Sidebar badge: leads waiting in the pool, and my follow-ups that are due.
export async function GET() {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [pool, due] = await Promise.all([
      db.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', accountId).is('owner_id', null).is('deal_id', null),
      db.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('owner_id', userId).lt('follow_up_at', new Date().toISOString()),
    ])
    return NextResponse.json({ pool: pool.count ?? 0, due: due.count ?? 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
