import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { isUuid } from '@/lib/filters/core'
import { cancelCampaign } from '@/lib/bulk-email/server'

type Params = { params: Promise<{ id: string }> }

// CC12: one bulk email with who it went to.
export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission('email.bulk')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: campaign } = await db.from('email_campaigns').select('id, created_by, subject, body, status, total, sent, failed, skipped, error, created_at, finished_at').eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
    if (!campaign) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data: recipients } = await db.from('email_campaign_recipients').select('id, lead_id, email, name, status, skip_reason, error, sent_at').eq('campaign_id', id).order('created_at').limit(1000)
    return NextResponse.json({ campaign, recipients: recipients ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Stop sending: people not yet emailed are skipped.
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await requirePermission('email.bulk')
    const { id } = await params
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!isUuid(id) || body?.status !== 'cancelled') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const ok = await cancelCampaign(supabaseAdmin(), ctx.accountId, id)
    return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'This email is no longer sending.' }, { status: 409 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
