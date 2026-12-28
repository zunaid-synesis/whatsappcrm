import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { syncErrorText } from '@/lib/data-sources/core'
import { loadSource, syncMixpanel } from '@/lib/data-sources/server'

export const maxDuration = 60

// "Sync now". Mixpanel allows ~60 calls an hour, so this is limited.
export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`mixpanel-sync:${userId}`, { limit: 6, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const s = await loadSource(db, accountId, 'mixpanel')
    if (!s) return NextResponse.json({ error: 'Connect Mixpanel first.' }, { status: 400 })
    try {
      const stats = await syncMixpanel(db, s)
      return NextResponse.json({ ok: true, stats })
    } catch (err) {
      const message = syncErrorText(err)
      await db.from('data_sources').update({ last_error: message, updated_at: new Date().toISOString() }).eq('id', s.id)
      return NextResponse.json({ ok: false, error: message })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
