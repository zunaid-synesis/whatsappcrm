import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { EMPTY_BRANDING, validateBrandingInput } from '@/lib/branding/branding'

// Settings → Branding. Everyone reads their workspace's branding through
// RLS in the root layout; this route is the admin-only editor. Writes use
// the service role after the role check, always scoped to the caller's
// account (the table has no client write policies, migration 077).

const COLUMNS = 'app_name, logo_url, brand_color, chrome_color, default_mode, font, font_scale, updated_at'

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin()
      .from('account_branding')
      .select(COLUMNS)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw error
    return NextResponse.json({ branding: data ?? { ...EMPTY_BRANDING, updated_at: null } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`branding:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const check = validateBrandingInput(body)
    if (!check.ok) return NextResponse.json({ error: check.error }, { status: 400 })

    const { data, error } = await supabaseAdmin()
      .from('account_branding')
      .upsert(
        {
          account_id: accountId,
          ...check.value,
          updated_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'account_id' },
      )
      .select(COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ branding: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
