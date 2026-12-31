import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { chatValueJudge } from '@/lib/duplicates/ai'
import { scanAllChats } from '@/lib/leads/chat-details'

export const maxDuration = 60

// "Find emails and phones in chats": reads every chat's incoming messages
// and saves the customer's email and second phone on their contact and
// leads (empty fields only). Admins. Runs for up to ~45s; when `more` is
// true, call again with { after: last } to carry on.
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`scan-chats:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { after?: unknown } | null
    const after = typeof body?.after === 'string' && isUuid(body.after) ? body.after : null
    const db = supabaseAdmin()
    const res = await scanAllChats(db, accountId, Date.now() + 45_000, chatValueJudge(db, accountId), after)
    return NextResponse.json(res)
  } catch (err) {
    return toErrorResponse(err)
  }
}
