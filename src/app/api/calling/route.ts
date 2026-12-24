import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { DEFAULT_CALLING, validateCallingInput } from '@/lib/calling/calling'
import { isAllowedIntegrationUrl } from '@/lib/calling/integration'
import { encrypt } from '@/lib/whatsapp/encryption'

// Settings → Calling. Every member reads the link settings (to draw call
// buttons) plus their own extension; only admins see the integration
// URL, and nobody gets the secret back except once, right after it is
// generated. Writes use the service role after the role check, always
// scoped to the caller's account (migration 078).

const PUBLIC_COLUMNS =
  'enabled, provider, custom_template, number_format, dial_prefix, sip_domain, integration_enabled, log_calls'

export async function GET() {
  try {
    const { accountId, userId, role } = await requireRole('viewer')
    const db = supabaseAdmin()
    const admin = hasMinRole(role, 'admin')
    const [{ data, error }, { data: profile }] = await Promise.all([
      db
        .from('account_calling')
        .select(`${PUBLIC_COLUMNS}, integration_url, integration_secret`)
        .eq('account_id', accountId)
        .maybeSingle(),
      db.from('profiles').select('phone_extension').eq('user_id', userId).maybeSingle(),
    ])
    if (error) throw error
    const { integration_url, integration_secret, ...rest } = data ?? {
      ...DEFAULT_CALLING,
      integration_url: null,
      integration_secret: null,
    }
    return NextResponse.json({
      calling: rest,
      extension: profile?.phone_extension ?? null,
      ...(admin ? { integration: { url: integration_url, has_secret: !!integration_secret } } : {}),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`calling:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const check = validateCallingInput(body)
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 })

    const row: Record<string, unknown> = { ...check.value }
    if (body && 'integration_url' in body) {
      const url = body.integration_url
      if (url === null || url === '') row.integration_url = null
      else if (typeof url !== 'string' || url.length > 1000 || !(await isAllowedIntegrationUrl(url.trim()))) {
        return NextResponse.json(
          { error: 'The integration URL must be a public https address (not localhost or a private network)' },
          { status: 400 },
        )
      } else row.integration_url = url.trim()
    }
    let newSecret: string | null = null
    if (body?.rotate_secret === true) {
      newSecret = `whcall_${randomBytes(24).toString('base64url')}`
      row.integration_secret = encrypt(newSecret)
    }

    const db = supabaseAdmin()
    const { data: current } = await db
      .from('account_calling')
      .select('provider, custom_template, integration_url, integration_secret')
      .eq('account_id', accountId)
      .maybeSingle()
    const merged = { ...current, ...row } as Record<string, unknown>
    if (merged.provider === 'custom' && !merged.custom_template) {
      return NextResponse.json({ error: 'Add a custom link containing {number}' }, { status: 400 })
    }
    if (row.integration_enabled === true && !(merged.integration_url && (merged.integration_secret || newSecret))) {
      return NextResponse.json({ error: 'Add the integration URL and generate a secret first' }, { status: 400 })
    }
    // A fresh integration gets a secret automatically.
    if (merged.integration_url && !merged.integration_secret && !newSecret) {
      newSecret = `whcall_${randomBytes(24).toString('base64url')}`
      row.integration_secret = encrypt(newSecret)
    }

    const { data, error } = await db
      .from('account_calling')
      .upsert(
        { account_id: accountId, ...row, updated_by: userId, updated_at: new Date().toISOString() },
        { onConflict: 'account_id' },
      )
      .select(`${PUBLIC_COLUMNS}, integration_url`)
      .single()
    if (error) throw error
    const { integration_url, ...calling } = data
    return NextResponse.json({
      calling,
      integration: { url: integration_url, has_secret: !!(merged.integration_secret || newSecret) },
      // Shown once; only its encrypted form is stored.
      ...(newSecret ? { secret: newSecret } : {}),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
