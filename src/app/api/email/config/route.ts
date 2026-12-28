import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { hasMinRole } from '@/lib/auth/roles'
import { encrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanEmailSettings, maskKey } from '@/lib/email/core'
import { checkSendGridKey } from '@/lib/email/sendgrid'
import { loadEmailConfig, newInboundToken } from '@/lib/email/server'

// Settings → Email (SendGrid). Anyone can see whether email is set up
// (to show the Email buttons); only admins see and change the settings.

function inboundUrl(token: string): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '')
  return `${base}/api/email/inbound/${token}`
}

async function describe(accountId: string, admin: boolean) {
  const config = await loadEmailConfig(supabaseAdmin(), accountId)
  if (!config) return { configured: false }
  const base = { configured: true, from_email: config.from_email, from_name: config.from_name, receiving: !!config.reply_to }
  if (!admin) return base
  return {
    ...base,
    reply_to: config.reply_to,
    signature: config.signature,
    key_hint: maskKey(config.api_key),
    inbound_url: inboundUrl(config.inbound_token),
    last_inbound_at: config.last_inbound_at,
  }
}

export async function GET() {
  try {
    const { accountId, role } = await getCurrentAccount()
    return NextResponse.json(await describe(accountId, hasMinRole(role, 'admin')))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`email-config:${userId}`, { limit: 20, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const { data: existing } = await db.from('email_config').select('id').eq('account_id', accountId).maybeSingle()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanEmailSettings(body, !!existing)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const s = clean.settings
    if (s.api_key) {
      const check = await checkSendGridKey(s.api_key)
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 })
    }
    const now = new Date().toISOString()
    const row: Record<string, unknown> = {
      from_email: s.from_email,
      from_name: s.from_name,
      reply_to: s.reply_to,
      signature: s.signature,
      updated_at: now,
    }
    if (s.api_key) row.api_key = encrypt(s.api_key)
    if (existing) {
      const { error } = await db.from('email_config').update(row).eq('account_id', accountId)
      if (error) throw error
    } else {
      const { error } = await db
        .from('email_config')
        .insert({ ...row, account_id: accountId, inbound_token: newInboundToken(), created_by: userId })
      if (error) throw error
    }
    return NextResponse.json(await describe(accountId, true))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const { error } = await supabaseAdmin().from('email_config').delete().eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ configured: false })
  } catch (err) {
    return toErrorResponse(err)
  }
}
