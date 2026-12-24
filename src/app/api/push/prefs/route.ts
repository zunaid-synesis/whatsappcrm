import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { parsePushPrefs } from '@/lib/push/prefs'

export async function GET() {
  try {
    const { userId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin()
      .from('profiles')
      .select('push_prefs')
      .eq('user_id', userId)
      .maybeSingle()
    if (error) throw error
    return NextResponse.json({ prefs: parsePushPrefs(data?.push_prefs) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Save the caller's own choices. Whatever is sent is normalized, so
// only known keys with valid values are stored.
export async function PUT(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const limit = checkRateLimit(`push-prefs:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { prefs?: unknown } | null
    if (!body || typeof body.prefs !== 'object' || body.prefs === null) {
      return NextResponse.json({ error: 'prefs is required' }, { status: 400 })
    }
    const prefs = parsePushPrefs(body.prefs)
    const { error } = await supabaseAdmin().from('profiles').update({ push_prefs: prefs }).eq('user_id', userId)
    if (error) throw error
    return NextResponse.json({ prefs })
  } catch (err) {
    return toErrorResponse(err)
  }
}
