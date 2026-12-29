import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { can, withPermissions } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { loadTemplate } from '@/lib/email-templates/server'

// Copy a template ("… (copy)").
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    if (!can(ctx, 'email_templates.manage')) return NextResponse.json({ error: 'You do not have permission to edit email templates.' }, { status: 403 })
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const t = await loadTemplate(db, ctx.accountId, id)
    if (!t) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data, error } = await db
      .from('email_templates')
      .insert({ account_id: ctx.accountId, name: `${t.name} (copy)`.slice(0, 120), subject: t.subject, mode: t.mode, design: t.design, html: t.html, text: t.text, created_by: ctx.userId, updated_by: ctx.userId })
      .select('id')
      .single()
    if (error) throw error
    return NextResponse.json({ id: data.id }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
