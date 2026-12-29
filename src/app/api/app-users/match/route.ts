import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { normalizeMatch } from '@/lib/app-users/core'
import { linkAppUsers } from '@/lib/app-users/server'

export const maxDuration = 60

/** How app users are matched with leads (admins): the settings, property names seen, and links per method. */
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const [{ data: acc }, { data: sample }, { data: links }] = await Promise.all([
      db.from('accounts').select('app_user_match').eq('id', accountId).maybeSingle(),
      db.from('app_users').select('properties').eq('account_id', accountId).order('last_seen_at', { ascending: false, nullsFirst: false }).limit(500),
      db.from('app_users').select('link_method').eq('account_id', accountId).not('lead_id', 'is', null).limit(50_000),
    ])
    const keys = new Map<string, number>()
    for (const r of (sample ?? []) as { properties: Record<string, unknown> | null }[]) for (const k of Object.keys(r.properties ?? {})) keys.set(k, (keys.get(k) ?? 0) + 1)
    const byMethod: Record<string, number> = {}
    for (const r of (links ?? []) as { link_method: string | null }[]) byMethod[r.link_method ?? 'email'] = (byMethod[r.link_method ?? 'email'] ?? 0) + 1
    return NextResponse.json({
      config: normalizeMatch(acc?.app_user_match),
      properties: [...keys.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 80),
      linked: byMethod,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Save the settings and match again now. */
export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`app-users-match:${userId}`, { limit: 20, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const cfg = normalizeMatch(body)
    const db = supabaseAdmin()
    const { error } = await db.from('accounts').update({ app_user_match: cfg }).eq('id', accountId)
    if (error) throw error
    const linked = await linkAppUsers(db, accountId)
    return NextResponse.json({ ok: true, config: cfg, linked })
  } catch (err) {
    return toErrorResponse(err)
  }
}
