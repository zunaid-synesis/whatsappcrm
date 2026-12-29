import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { MODES, cleanAssignments, type Mode } from '@/lib/distribution/core'
import { applyAssignments, eligibleAgents } from '@/lib/distribution/server'

export const maxDuration = 60

// CC9: apply the split the team lead confirmed.
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('leads.assign')
    const limit = checkRateLimit(`distribute-apply:${ctx.userId}`, { limit: 30, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const db = supabaseAdmin()
    const eligible = await eligibleAgents(db, ctx.accountId)
    const list = cleanAssignments(body?.assignments, new Set(eligible.keys()))
    if ('error' in list) return NextResponse.json({ error: list.error }, { status: 400 })
    const mode = body?.mode === 'pull_back' ? 'pull_back' : MODES.includes(body?.mode as Mode) ? (body?.mode as string) : 'manual'
    const out = await applyAssignments(db, ctx, list, mode)
    return NextResponse.json(out)
  } catch (err) {
    return toErrorResponse(err)
  }
}
