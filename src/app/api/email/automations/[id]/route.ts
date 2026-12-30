import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { isUuid } from '@/lib/filters/core'
import { cleanAutomationInput, nextRunAt, type AutomationStatus } from '@/lib/email-automations/core'
import { AUTOMATION_COLUMNS, type AutomationRow } from '@/lib/email-automations/server'
import { loadEmailConfig } from '@/lib/email/server'

type Ctx = { params: Promise<{ id: string }> }

async function load(accountId: string, id: string): Promise<AutomationRow | null> {
  if (!isUuid(id)) return null
  const { data } = await supabaseAdmin().from('email_automations').select(AUTOMATION_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as AutomationRow | null) ?? null
}

// One automation with its sends (each run is a bulk email).
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const ctx = await requirePermission('email.bulk')
    const a = await load(ctx.accountId, (await params).id)
    if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data: runs } = await supabaseAdmin()
      .from('email_campaigns')
      .select('id, status, total, sent, failed, skipped, error, created_at, finished_at')
      .eq('automation_id', a.id)
      .order('created_at', { ascending: false })
      .limit(50)
    return NextResponse.json({ automation: a, runs: runs ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Edit it, or change its status: { status: 'active' | 'paused' }.
export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const ctx = await requirePermission('email.bulk')
    const a = await load(ctx.accountId, (await params).id)
    if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const db = supabaseAdmin()
    let patch: Record<string, unknown> = {}
    if (body && ('name' in body || 'subject' in body)) {
      const out = cleanAutomationInput(body)
      if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 })
      if (a.status === 'done' && out.input.mode === 'once') return NextResponse.json({ error: 'This one already sent. Make a new automation instead.' }, { status: 400 })
      patch = { ...out.input }
    }
    let status: AutomationStatus = a.status
    if (body?.status === 'active' || body?.status === 'paused') {
      if (a.status === 'done') return NextResponse.json({ error: 'This one already sent.' }, { status: 400 })
      status = body.status
      if (status === 'active' && !(await loadEmailConfig(db, ctx.accountId))) return NextResponse.json({ error: 'Email is not set up. Add your SendGrid key in Settings → Email.' }, { status: 400 })
    }
    const mode = (patch.mode as AutomationRow['mode'] | undefined) ?? a.mode
    const sendAt = 'send_at' in patch ? (patch.send_at as string | null) : a.send_at
    const { data, error } = await db
      .from('email_automations')
      .update({ ...patch, status, last_error: status === 'active' ? null : a.last_error, next_run_at: nextRunAt({ status, mode, send_at: sendAt, last_run_at: a.last_run_at }), updated_at: new Date().toISOString() })
      .eq('id', a.id)
      .eq('account_id', ctx.accountId)
      .select(AUTOMATION_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ automation: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const ctx = await requirePermission('email.bulk')
    const a = await load(ctx.accountId, (await params).id)
    if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('email_automations').delete().eq('id', a.id).eq('account_id', ctx.accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
