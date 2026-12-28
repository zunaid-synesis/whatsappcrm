import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { accountCountry } from '@/lib/phone/account-country'

// The workspace's default country for reading phone numbers (any member).
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ country: await accountCountry(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
