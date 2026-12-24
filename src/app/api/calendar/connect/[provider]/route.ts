import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { siteOrigin } from '@/lib/calendar/notify'
import { authorizeUrl, providerCreds, type OAuthProvider } from '@/lib/calendar/sync/providers'
import { OAUTH_COOKIE, OAUTH_COOKIE_PATH, newOAuthState } from '@/lib/calendar/sync/oauth-state'

// Start connecting my Google or Microsoft calendar.
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    await requireRole('agent')
    const { provider } = await params
    const origin = siteOrigin(new URL(request.url).origin)
    if (provider !== 'google' && provider !== 'microsoft') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!providerCreds(provider as OAuthProvider)) {
      return NextResponse.redirect(`${origin}/settings?tab=calendars&error=not_configured`)
    }
    const { state, cookie } = newOAuthState(provider)
    const res = NextResponse.redirect(authorizeUrl(provider as OAuthProvider, state, `${origin}/api/calendar/oauth/${provider}`))
    res.cookies.set(OAUTH_COOKIE, cookie, {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax',
      path: OAUTH_COOKIE_PATH,
      maxAge: 600,
    })
    return res
  } catch (err) {
    return toErrorResponse(err)
  }
}
