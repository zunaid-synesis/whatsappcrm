import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { listEventNames, MixpanelError } from '@/lib/data-sources/mixpanel'
import { loadSource, mixpanelConfig } from '@/lib/data-sources/server'

// The event names in the connected Mixpanel project, for picking what App users keeps.
export async function GET() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`app-users-events:${userId}`, { limit: 10, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const s = await loadSource(supabaseAdmin(), accountId, 'mixpanel')
    if (!s?.secret_enc) return NextResponse.json({ error: 'Connect Mixpanel first.' }, { status: 400 })
    try {
      return NextResponse.json({ events: await listEventNames(mixpanelConfig(s), decrypt(s.secret_enc)) })
    } catch (err) {
      return NextResponse.json({ error: err instanceof MixpanelError ? err.message : 'Could not reach Mixpanel.' }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
