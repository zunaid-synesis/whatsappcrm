import { emailHtmlToText } from '@/lib/email-templates/core'
import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { fillPlaceholders, fillPlaceholdersHtml } from '@/lib/email/core'
import { loadEmailConfig } from '@/lib/email/server'
import { summarize } from '@/lib/bulk-email/core'
import { plannedFromBody, sendingRoom } from '@/lib/bulk-email/request'

// CC12: who would get the email, who is skipped and why, and how it reads for the first few.
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('email.bulk')
    const limit = checkRateLimit(`bulk-email-preview:${ctx.userId}`, { limit: 60, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const db = supabaseAdmin()
    const out = await plannedFromBody(db, ctx, body)
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })
    const config = await loadEmailConfig(db, ctx.accountId)
    const subject = typeof body?.subject === 'string' ? body.subject : ''
    const html = typeof body?.html === 'string' && body.html.trim() ? body.html : null
    const text = html ? '' : typeof body?.body === 'string' ? body.body : ''
    const contacts = out.planned.filter((p) => p.status === 'queued').slice(0, 3)
    const withContact = contacts.map((c) => c.contact_id).filter((x): x is string => !!x)
    const { data: people } = withContact.length ? await db.from('contacts').select('id, name, email, phone, company').eq('account_id', ctx.accountId).in('id', withContact) : { data: [] }
    const samples = contacts.map((c) => {
      const p = c.contact_id ? (people ?? []).find((x) => x.id === c.contact_id) : undefined as { name: string | null; email: string | null; phone: string | null; company: string | null } | undefined
      const v = { name: p?.name ?? c.name, email: c.email, phone: p?.phone ?? null, company: p?.company ?? null }
      return { to: c.email, name: v.name, subject: fillPlaceholders(subject, v), body: html ? emailHtmlToText(fillPlaceholdersHtml(html, v)).slice(0, 4000) : fillPlaceholders(text, v) }
    })
    return NextResponse.json({ ...summarize(out.planned), samples, emailReady: !!config, from: config ? { email: config.from_email, name: config.from_name } : null, ...(await sendingRoom(db, ctx.accountId)) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
