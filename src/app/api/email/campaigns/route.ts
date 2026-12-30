import { NextResponse, after } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { loadEmailConfig } from '@/lib/email/server'
import { cleanCampaignInput } from '@/lib/bulk-email/core'
import { plannedFromBody, sendingRoom } from '@/lib/bulk-email/request'
import { createCampaign, sendCampaignBatch } from '@/lib/bulk-email/server'

export const maxDuration = 60
const COLUMNS = 'id, created_by, subject, status, total, sent, failed, skipped, error, created_at, finished_at, audience, automation_id'

// CC12: past and current bulk emails, and today's sending room.
export async function GET() {
  try {
    const ctx = await requirePermission('email.bulk')
    const db = supabaseAdmin()
    const { data, error } = await db.from('email_campaigns').select(COLUMNS).eq('account_id', ctx.accountId).order('created_at', { ascending: false }).limit(50)
    if (error) throw error
    return NextResponse.json({ campaigns: data ?? [], ...(await sendingRoom(db, ctx.accountId)), emailReady: !!(await loadEmailConfig(db, ctx.accountId)) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Start a bulk email. Sending happens in batches (now, then on the cron) within the daily limit.
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('email.bulk')
    const limit = checkRateLimit(`bulk-email-start:${ctx.userId}`, { limit: 10, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const input = cleanCampaignInput(body)
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const db = supabaseAdmin()
    if (!(await loadEmailConfig(db, ctx.accountId))) return NextResponse.json({ error: 'Email is not set up. Add your SendGrid key in Settings → Email.', code: 'not_configured' }, { status: 400 })
    const out = await plannedFromBody(db, ctx, body)
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })
    if (!out.planned.some((p) => p.status === 'queued')) return NextResponse.json({ error: 'Nobody on this list can be emailed.' }, { status: 400 })
    const id = await createCampaign(db, { accountId: ctx.accountId, userId: ctx.userId, subject: input.subject, body: input.body, html: input.html, templateId: input.template_id, planned: out.planned, audience: body?.audience === 'app_users' ? 'app_users' : 'leads' })
    const { data: campaign } = await db.from('email_campaigns').select('id, account_id, created_by, subject, body, body_html').eq('id', id).single()
    if (campaign) after(() => sendCampaignBatch(db, campaign as { id: string; account_id: string; created_by: string | null; subject: string; body: string; body_html: string | null }, Date.now() + 45_000).then(() => undefined))
    return NextResponse.json({ id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
