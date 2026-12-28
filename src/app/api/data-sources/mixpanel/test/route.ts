import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanMixpanelInput } from '@/lib/data-sources/core'
import { listEventNames, MixpanelError } from '@/lib/data-sources/mixpanel'
import { loadSource } from '@/lib/data-sources/server'

// Test the details in the form (or the saved ones) and list the project's events.
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`mixpanel-test:${userId}`, { limit: 10, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const existing = await loadSource(supabaseAdmin(), accountId, 'mixpanel')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanMixpanelInput(body, !!existing?.secret_enc)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const secret = clean.secret ?? decrypt(existing!.secret_enc!)
    try {
      const events = await listEventNames(clean.config, secret)
      return NextResponse.json({ ok: true, events })
    } catch (err) {
      const message = err instanceof MixpanelError ? err.message : 'Could not reach Mixpanel.'
      return NextResponse.json({ ok: false, error: message }, { status: 200 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
