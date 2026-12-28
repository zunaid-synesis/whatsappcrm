import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { openCount } from '@/lib/duplicates/server'

// Open duplicate suggestions (sidebar badge).
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ open: await openCount(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
