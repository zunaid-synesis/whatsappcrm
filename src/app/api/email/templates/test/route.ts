import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { isEmail } from '@/lib/email/core'
import { EmailError } from '@/lib/email/server'
import { normalizeDesign, renderDesign } from '@/lib/email-templates/core'
import { sendTestEmail } from '@/lib/email-templates/server'

// Send what's in the editor to yourself: { subject, mode, design | html }.
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const limit = checkRateLimit(`email-tpl-test:${ctx.userId}`, { limit: 10, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const html = body.mode === 'html' ? (typeof body.html === 'string' ? body.html.slice(0, 500_000) : '') : renderDesign(normalizeDesign(body.design), '', { send: true })
    if (!html.trim()) return NextResponse.json({ error: 'Nothing to send yet.' }, { status: 400 })
    const { data: auth } = await ctx.supabase.auth.getUser()
    const to = auth.user?.email ?? ''
    if (!isEmail(to)) return NextResponse.json({ error: 'Your account has no email address.' }, { status: 400 })
    const { data: me } = await supabaseAdmin().from('profiles').select('full_name').eq('user_id', ctx.userId).maybeSingle()
    try {
      await sendTestEmail(supabaseAdmin(), { accountId: ctx.accountId, to, name: (me?.full_name as string | null) ?? null, subject: typeof body.subject === 'string' ? body.subject : '', html })
    } catch (err) {
      if (err instanceof EmailError) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
    return NextResponse.json({ ok: true, to })
  } catch (err) {
    return toErrorResponse(err)
  }
}
