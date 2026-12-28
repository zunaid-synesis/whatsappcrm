import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { leadScopeOf } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// Sidebar badge: leads waiting in the pool, and my follow-ups that are due.
export async function GET() {
  try {
    const ctx = await getPermissionContext()
    const { accountId, userId } = ctx
    const db = supabaseAdmin()
    // The pool (unassigned leads) is only for those who hand leads out.
    const seesPool = leadScopeOf(ctx).all
    const [pool, due] = await Promise.all([
      seesPool
        ? db.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', accountId).is('owner_id', null).is('deal_id', null)
        : Promise.resolve({ count: 0 }),
      db.from('leads').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('owner_id', userId).lt('follow_up_at', new Date().toISOString()),
    ])
    return NextResponse.json({ pool: pool.count ?? 0, due: due.count ?? 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
