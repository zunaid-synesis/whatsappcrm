import { NextResponse, after } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { APP_SOURCE_COLUMNS, syncAppUsers, type AppSourceRow } from '@/lib/app-users/server'

export const maxDuration = 60

// Sync App users now (admins), in the background. Mixpanel allows about 60 calls an hour, so a few per hour.
export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`app-users-sync:${userId}`, { limit: 6, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const { data } = await db.from('data_sources').select(APP_SOURCE_COLUMNS).eq('account_id', accountId).in('kind', ['mixpanel', 'database']).eq('enabled', true)
    const rows = (data ?? []) as AppSourceRow[]
    if (!rows.length) return NextResponse.json({ error: 'Nothing to sync. Set up App users in Settings → Data sources.' }, { status: 400 })
    after(async () => {
      const deadline = Date.now() + 50_000
      for (const r of rows) await syncAppUsers(db, r, deadline).catch((err) => console.error('[app-users] sync now failed:', err))
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
