import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentAccount } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { siteOrigin } from '@/lib/calendar/notify'
import { exchangeCode } from '@/lib/calendar/sync/providers'
import { checkOAuthState } from '@/lib/calendar/sync/oauth-state'
import { SHEETS_COOKIE, SHEETS_COOKIE_PATH } from '@/lib/leads/sources/google'

// Google sends the admin back here after they agree to Sheets access.
export async function GET(request: NextRequest) {
  const url = new URL(request.url)
  const origin = siteOrigin(url.origin)
  const back = (q: string) => {
    const res = NextResponse.redirect(`${origin}/settings?tab=lead-sources&${q}`)
    res.cookies.set(SHEETS_COOKIE, '', { path: SHEETS_COOKIE_PATH, maxAge: 0 })
    return res
  }
  if (url.searchParams.get('error')) return back('error=denied')
  if (!checkOAuthState('gsheets', request.cookies.get(SHEETS_COOKIE)?.value, url.searchParams.get('state'))) return back('error=state')
  const code = url.searchParams.get('code')
  if (!code) return back('error=denied')

  let accountId: string
  let userId: string
  try {
    const me = await getCurrentAccount()
    if (!hasMinRole(me.role, 'admin')) return back('error=denied')
    ;({ accountId, userId } = me)
  } catch {
    return NextResponse.redirect(`${origin}/login`)
  }

  try {
    const t = await exchangeCode('google', code, `${origin}/api/leads/sources/google/oauth`)
    if (!t.refreshToken) return back('error=no_refresh')
    const { error } = await supabaseAdmin()
      .from('lead_source_accounts')
      .upsert(
        {
          account_id: accountId,
          provider: 'google',
          external_id: null,
          external_name: t.email,
          access_token_enc: encrypt(t.accessToken),
          refresh_token_enc: encrypt(t.refreshToken),
          token_expires_at: new Date(t.expiresAt).toISOString(),
          status: 'active',
          last_error: null,
          connected_by: userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'account_id,provider' },
      )
    if (error) throw error
    return back('connected=google')
  } catch (err) {
    console.warn('[leads] google sheets oauth failed:', (err as Error)?.message)
    return back('error=failed')
  }
}
