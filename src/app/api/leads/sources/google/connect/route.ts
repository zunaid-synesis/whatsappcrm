import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { siteOrigin } from '@/lib/calendar/notify'
import { providerCreds } from '@/lib/calendar/sync/providers'
import { newOAuthState } from '@/lib/calendar/sync/oauth-state'
import { SHEETS_COOKIE, SHEETS_COOKIE_PATH, sheetsAuthorizeUrl } from '@/lib/leads/sources/google'


// Start connecting the workspace's Google account for Sheets (admins).
export async function GET(request: Request) {
  try {
    await requireRole('admin')
    const origin = siteOrigin(new URL(request.url).origin)
    if (!providerCreds('google')) return NextResponse.redirect(`${origin}/settings?tab=lead-sources&error=not_configured`)
    const { state, cookie } = newOAuthState('gsheets')
    const res = NextResponse.redirect(sheetsAuthorizeUrl(state, `${origin}/api/leads/sources/google/oauth`))
    res.cookies.set(SHEETS_COOKIE, cookie, {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax',
      path: SHEETS_COOKIE_PATH,
      maxAge: 600,
    })
    return res
  } catch (err) {
    return toErrorResponse(err)
  }
}
