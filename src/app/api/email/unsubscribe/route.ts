import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { verifyUnsubscribe } from '@/lib/bulk-email/unsubscribe'

/** The link in the email: show the confirm page (link scanners won't unsubscribe anyone). */
export async function GET(request: Request) {
  const url = new URL(request.url)
  const t = url.searchParams.get('t') ?? ''
  return NextResponse.redirect(new URL(`/unsubscribe?t=${encodeURIComponent(t)}`, url.origin), 303)
}

/** One-click unsubscribe (mail apps) and the confirm button. Public; the signed token is the proof. */
export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const limit = checkRateLimit(`unsubscribe:${ip}`, { limit: 30, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const url = new URL(request.url)
  let token = url.searchParams.get('t')
  if (!token) {
    const body = (await request.json().catch(() => null)) as { t?: unknown } | null
    token = typeof body?.t === 'string' ? body.t : null
  }
  const claims = verifyUnsubscribe(token)
  if (!claims) return NextResponse.json({ error: 'This unsubscribe link is not valid.' }, { status: 400 })
  const { error } = await supabaseAdmin()
    .from('email_suppressions')
    .upsert({ account_id: claims.accountId, email: claims.email.toLowerCase(), reason: 'unsubscribed' }, { onConflict: 'account_id,email' })
  if (error) return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
