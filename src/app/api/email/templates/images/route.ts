import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { can, withPermissions } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { EmailError } from '@/lib/email/server'
import { uploadEmailImage } from '@/lib/email-templates/server'

// Upload an image for an email template (form field "file"). Returns its public address.
export async function POST(request: Request) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    if (!can(ctx, 'email_templates.manage')) return NextResponse.json({ error: 'You do not have permission to edit email templates.' }, { status: 403 })
    const limit = checkRateLimit(`email-tpl-img:${ctx.userId}`, { limit: 60, windowMs: 60 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const form = await request.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'Pick an image.' }, { status: 400 })
    try {
      return NextResponse.json({ url: await uploadEmailImage(supabaseAdmin(), ctx.accountId, file) }, { status: 201 })
    } catch (err) {
      if (err instanceof EmailError) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
