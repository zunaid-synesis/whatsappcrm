import { after, NextResponse, type NextRequest } from 'next/server'
import { getCurrentAccount } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { siteOrigin } from '@/lib/calendar/notify'
import { exchangeCode, type OAuthProvider } from '@/lib/calendar/sync/providers'
import { CONNECTION_COLUMNS, syncConnectionBusy, type ConnectionRow } from '@/lib/calendar/sync'
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH, checkOAuthState } from '@/lib/calendar/sync/oauth-state'

// Google / Microsoft send the person back here after they agree.
export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params
  const url = new URL(request.url)
  const origin = siteOrigin(url.origin)
  const back = (q: string) => {
    const res = NextResponse.redirect(`${origin}/settings?tab=calendars&${q}`)
    res.cookies.set(OAUTH_COOKIE, '', { path: OAUTH_COOKIE_PATH, maxAge: 0 })
    return res
  }
  if (provider !== 'google' && provider !== 'microsoft') return back('error=unknown')
  if (url.searchParams.get('error')) return back('error=denied')
  if (!checkOAuthState(provider, request.cookies.get(OAUTH_COOKIE)?.value, url.searchParams.get('state'))) {
    return back('error=state')
  }
  const code = url.searchParams.get('code')
  if (!code) return back('error=denied')

  let userId: string
  try {
    ;({ userId } = await getCurrentAccount())
  } catch {
    return NextResponse.redirect(`${origin}/login`)
  }

  try {
    const t = await exchangeCode(provider as OAuthProvider, code, `${origin}/api/calendar/oauth/${provider}`)
    const db = supabaseAdmin()
    const row: Record<string, unknown> = {
      user_id: userId,
      provider,
      external_account: t.email,
      label: provider === 'google' ? 'Google Calendar' : 'Outlook',
      access_token_enc: encrypt(t.accessToken),
      token_expires_at: new Date(t.expiresAt).toISOString(),
      status: 'active',
      last_error: null,
      last_synced_at: null,
      updated_at: new Date().toISOString(),
    }
    if (t.refreshToken) row.refresh_token_enc = encrypt(t.refreshToken)
    const { data: existing } = await db
      .from('calendar_connections')
      .select('id')
      .eq('user_id', userId)
      .eq('provider', provider)
      .maybeSingle()
    const { data: saved, error } = existing
      ? await db.from('calendar_connections').update(row).eq('id', existing.id).select(CONNECTION_COLUMNS).single()
      : await db.from('calendar_connections').insert(row).select(CONNECTION_COLUMNS).single()
    if (error) throw error
    if (!(saved as ConnectionRow).refresh_token_enc) {
      return back('error=no_refresh')
    }
    after(() => syncConnectionBusy(db, saved as ConnectionRow).catch(() => undefined))
    return back(`connected=${provider}`)
  } catch (err) {
    console.warn('[calendar] oauth callback failed:', (err as Error)?.message)
    return back('error=failed')
  }
}
