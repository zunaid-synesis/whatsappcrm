import { cache } from 'react'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { createClient } from '@/lib/supabase/server'
import { EMPTY_BRANDING, resolveBranding, type BrandingSettings, type ResolvedBranding } from './branding'

const COLUMNS = 'app_name, logo_url, brand_color, chrome_color, default_mode, font, font_scale'

function hasSessionCookie(names: string[]): boolean {
  return names.some((n) => n.startsWith('sb-') && n.includes('-auth-token'))
}

/**
 * Branding of the workspace named by BRAND_ACCOUNT_ID: what sign-in pages
 * and the install manifest show, before anyone is signed in.
 */
export const getPublicBranding = cache(async (): Promise<ResolvedBranding> => {
  const accountId = process.env.BRAND_ACCOUNT_ID?.trim()
  if (!accountId || !process.env.SUPABASE_SERVICE_ROLE_KEY) return resolveBranding(EMPTY_BRANDING)
  try {
    const { data } = await supabaseAdmin()
      .from('account_branding')
      .select(COLUMNS)
      .eq('account_id', accountId)
      .maybeSingle()
    return resolveBranding((data as BrandingSettings | null) ?? EMPTY_BRANDING)
  } catch {
    return resolveBranding(EMPTY_BRANDING)
  }
})

/**
 * Branding for this request: the signed-in member's workspace, else the
 * public branding. RLS limits the read to the caller's own workspace, so
 * one query (no profile lookup) finds the right row. Cached per request.
 */
export const getRequestBranding = cache(async (): Promise<ResolvedBranding> => {
  try {
    const store = await cookies()
    if (!hasSessionCookie(store.getAll().map((c) => c.name))) return getPublicBranding()
    const supabase = await createClient()
    const { data, error } = await supabase.from('account_branding').select(COLUMNS).maybeSingle()
    if (error || !data) {
      // Signed in but not customised (or the session is stale): defaults.
      return error ? getPublicBranding() : resolveBranding(EMPTY_BRANDING)
    }
    return resolveBranding(data as BrandingSettings)
  } catch {
    return resolveBranding(EMPTY_BRANDING)
  }
})
