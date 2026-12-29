import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { can, withPermissions } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { cleanTemplateInput } from '@/lib/email-templates/core'
import { loadTemplate, templateRow, templateSendHtml } from '@/lib/email-templates/server'

type P = { params: Promise<{ id: string }> }

// One template, with the HTML it sends (for the compose windows).
export async function GET(_req: Request, { params }: P) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const t = await loadTemplate(supabaseAdmin(), ctx.accountId, id)
    if (!t) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ template: t, sendHtml: templateSendHtml(t), canManage: can(ctx, 'email_templates.manage') })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request, { params }: P) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    if (!can(ctx, 'email_templates.manage')) return NextResponse.json({ error: 'You do not have permission to edit email templates.' }, { status: 403 })
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const clean = cleanTemplateInput(await request.json().catch(() => null))
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('email_templates')
      .update({ ...templateRow(clean.input), updated_by: ctx.userId, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id, updated_at')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ ok: true, updated_at: data.updated_at })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_req: Request, { params }: P) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    if (!can(ctx, 'email_templates.manage')) return NextResponse.json({ error: 'You do not have permission to edit email templates.' }, { status: 403 })
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin().from('email_templates').delete().eq('id', id).eq('account_id', ctx.accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
