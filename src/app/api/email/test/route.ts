import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { isEmail, textToHtml, withSignature } from '@/lib/email/core'
import { SendGridError, sendGridMail } from '@/lib/email/sendgrid'
import { loadEmailConfig } from '@/lib/email/server'

// Send a test email to the admin's own address.
export async function POST() {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`email-test:${userId}`, { limit: 5, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const config = await loadEmailConfig(db, accountId)
    if (!config) return NextResponse.json({ error: 'Save your SendGrid settings first.' }, { status: 400 })
    const { data: me } = await db.from('profiles').select('email, full_name').eq('user_id', userId).maybeSingle()
    const to = (me?.email as string | undefined)?.trim().toLowerCase()
    if (!isEmail(to)) return NextResponse.json({ error: 'Your profile has no email address.' }, { status: 400 })
    const text = withSignature(
      'This is a test email from your CRM. If you can read this, SendGrid is set up correctly.\n\nReply to it to check that replies come back into the CRM (only when "Receive replies" is set up).',
      config.signature,
    )
    try {
      await sendGridMail({
        apiKey: config.api_key,
        from: { email: config.from_email, name: config.from_name },
        to: { email: to, name: (me?.full_name as string | null) ?? null },
        replyTo: config.reply_to,
        subject: 'Test email from your CRM',
        text,
        html: textToHtml(text),
      })
    } catch (err) {
      return NextResponse.json({ error: err instanceof SendGridError ? err.message : 'Could not reach SendGrid.' }, { status: 400 })
    }
    return NextResponse.json({ sent_to: to })
  } catch (err) {
    return toErrorResponse(err)
  }
}
