import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { can, withPermissions } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { STARTERS, cleanTemplateInput, starterDesign, type Starter } from '@/lib/email-templates/core'
import { TEMPLATE_LIST_COLUMNS, templateRow } from '@/lib/email-templates/server'

// Email templates: everyone who can send email lists and uses them.
export async function GET() {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const db = supabaseAdmin()
    const { data, error } = await db.from('email_templates').select(TEMPLATE_LIST_COLUMNS).eq('account_id', ctx.accountId).order('updated_at', { ascending: false }).limit(500)
    if (error) throw error
    const people = [...new Set((data ?? []).flatMap((t) => [t.created_by, t.updated_by]).filter((x): x is string => !!x))]
    const { data: profiles } = people.length ? await db.from('profiles').select('user_id, full_name').in('user_id', people) : { data: [] }
    const names = new Map((profiles ?? []).map((p) => [p.user_id as string, (p.full_name as string | null) ?? null]))
    return NextResponse.json({
      templates: (data ?? []).map((t) => ({ ...t, created_by_name: t.created_by ? names.get(t.created_by) ?? null : null, updated_by_name: t.updated_by ? names.get(t.updated_by) ?? null : null })),
      canManage: can(ctx, 'email_templates.manage'),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// New template: { starter, name } or a full template.
export async function POST(request: Request) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    if (!can(ctx, 'email_templates.manage')) return NextResponse.json({ error: 'You do not have permission to edit email templates.' }, { status: 403 })
    const limit = checkRateLimit(`email-tpl-new:${ctx.userId}`, { limit: 30, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    let raw: unknown = body
    if (typeof body.starter === 'string') {
      const kind: Starter = STARTERS.includes(body.starter as Starter) ? (body.starter as Starter) : 'blank'
      const s = starterDesign(kind)
      raw = { name: typeof body.name === 'string' && body.name.trim() ? body.name : 'Untitled template', subject: s.subject, mode: 'design', design: s.design }
    }
    const clean = cleanTemplateInput(raw)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const { count } = await supabaseAdmin().from('email_templates').select('id', { count: 'exact', head: true }).eq('account_id', ctx.accountId)
    if ((count ?? 0) >= 500) return NextResponse.json({ error: 'You can keep up to 500 templates.' }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('email_templates')
      .insert({ account_id: ctx.accountId, ...templateRow(clean.input), created_by: ctx.userId, updated_by: ctx.userId })
      .select('id')
      .single()
    if (error) throw error
    return NextResponse.json({ id: data.id }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
