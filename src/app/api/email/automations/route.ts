import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanAutomationInput, nextRunAt } from '@/lib/email-automations/core'
import { AUTOMATION_COLUMNS } from '@/lib/email-automations/server'
import { loadEmailConfig } from '@/lib/email/server'

// Email automations (marketing email to filtered leads or app users). Needs "Send bulk email".
export async function GET() {
  try {
    const ctx = await requirePermission('email.bulk')
    const db = supabaseAdmin()
    const { data, error } = await db.from('email_automations').select(AUTOMATION_COLUMNS).eq('account_id', ctx.accountId).order('created_at', { ascending: false }).limit(200)
    if (error) throw error
    return NextResponse.json({ automations: data ?? [], emailReady: !!(await loadEmailConfig(db, ctx.accountId)) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Create one. `start: true` turns it on straight away; otherwise it's saved as a draft.
export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('email.bulk')
    const limit = checkRateLimit(`email-automation-save:${ctx.userId}`, { limit: 60, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const out = cleanAutomationInput(body)
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })
    const db = supabaseAdmin()
    const status = body?.start === true ? 'active' : 'draft'
    if (status === 'active' && !(await loadEmailConfig(db, ctx.accountId))) return NextResponse.json({ error: 'Email is not set up. Add your SendGrid key in Settings → Email.' }, { status: 400 })
    const next = nextRunAt({ status, mode: out.input.mode, send_at: out.input.send_at, last_run_at: null })
    const { data, error } = await db
      .from('email_automations')
      .insert({ account_id: ctx.accountId, created_by: ctx.userId, ...out.input, status, next_run_at: next })
      .select(AUTOMATION_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ automation: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
