import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { MixpanelError, sampleProfileProperties } from '@/lib/data-sources/mixpanel'
import { loadSource, mixpanelConfig } from '@/lib/data-sources/server'

// The profile properties in the connected Mixpanel project, to pick which ones to sync.
export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`mixpanel-props:${userId}`, { limit: 6, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const s = await loadSource(supabaseAdmin(), accountId, 'mixpanel')
    if (!s?.secret_enc) return NextResponse.json({ error: 'Save the Mixpanel connection first.' }, { status: 400 })
    try {
      return NextResponse.json(await sampleProfileProperties(mixpanelConfig(s), decrypt(s.secret_enc)))
    } catch (err) {
      return NextResponse.json({ error: err instanceof MixpanelError ? err.message : 'Could not reach Mixpanel.' }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
