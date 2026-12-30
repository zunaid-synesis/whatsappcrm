import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { createClient } from '@/lib/supabase/server'
import { verifiedFactors } from '@/lib/auth/mfa'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

// GET — does my account require two-step sign-in, and have I set it up?
// Works even before setup (the data rules hide the account then), so it
// reads with the server key, scoped to the caller's own profile.
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const db = supabaseAdmin()
  const { data: profile } = await db.from('profiles').select('account_id, account_role').eq('user_id', user.id).maybeSingle()
  let required = false
  if (profile?.account_id) {
    const { data: account } = await db.from('accounts').select('require_mfa').eq('id', profile.account_id).maybeSingle()
    required = !!(account as { require_mfa?: boolean } | null)?.require_mfa
  }
  return NextResponse.json({ required, enrolled: verifiedFactors(user.factors).length > 0, role: profile?.account_role ?? null })
}

// PATCH { required: boolean } — admins turn "everyone must use two-step sign-in" on or off.
export async function PATCH(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const limit = checkRateLimit(`admin:requireMfa:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { required?: unknown } | null
    if (typeof body?.required !== 'boolean') return NextResponse.json({ error: 'required must be true or false' }, { status: 400 })
    if (body.required) {
      // Don't let an admin lock everyone in before they can get in themselves.
      const {
        data: { user },
      } = await ctx.supabase.auth.getUser()
      const { data: aal } = await ctx.supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (!verifiedFactors(user?.factors).length || aal?.currentLevel !== 'aal2') {
        return NextResponse.json({ error: 'Set up two-step sign-in for yourself first.' }, { status: 400 })
      }
    }
    const { error } = await supabaseAdmin().from('accounts').update({ require_mfa: body.required }).eq('id', ctx.accountId)
    if (error) throw error
    return NextResponse.json({ required: body.required })
  } catch (err) {
    return toErrorResponse(err)
  }
}
