import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { accountCountry, clearAccountCountry } from '@/lib/phone/account-country'
import { isCountryCode } from '@/lib/phone/normalize'

// The workspace's default country for reading phone numbers (any member).
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ country: await accountCountry(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Admins change it: a country code, or null for "no default country".
export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { country?: unknown } | null
    const country = body?.country === null ? null : isCountryCode(body?.country) ? body.country : undefined
    if (country === undefined) return NextResponse.json({ error: 'Unknown country' }, { status: 400 })
    const { error } = await supabaseAdmin().from('accounts').update({ default_country: country }).eq('id', accountId)
    if (error) throw error
    clearAccountCountry(accountId)
    return NextResponse.json({ country })
  } catch (err) {
    return toErrorResponse(err)
  }
}
