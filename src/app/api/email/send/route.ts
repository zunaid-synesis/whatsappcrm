import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanSendInput } from '@/lib/email/core'
import { EmailError, sendEmail } from '@/lib/email/server'

// Send an email to a contact.
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`email-send:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const clean = cleanSendInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const i = clean.input
    try {
      const email = await sendEmail(supabaseAdmin(), {
        accountId,
        userId,
        contactId: i.contact_id,
        leadId: i.lead_id,
        subject: i.subject,
        text: i.text,
        html: i.html,
        replyToId: i.reply_to_id,
      })
      return NextResponse.json({ email }, { status: 201 })
    } catch (err) {
      if (err instanceof EmailError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
