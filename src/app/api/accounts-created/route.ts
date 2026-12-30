import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { parseSignupQuery } from '@/lib/accounts-created/core'
import { loadSignups } from '@/lib/accounts-created/server'

// Accounts created in your app, by sign-up date (from every App users source). Needs the "Accounts created" page.
export async function GET(request: Request) {
  try {
    const ctx = await requirePermission('page.accounts_created')
    const q = parseSignupQuery(new URL(request.url).searchParams)
    return NextResponse.json(await loadSignups(supabaseAdmin(), ctx.accountId, q))
  } catch (err) {
    return toErrorResponse(err)
  }
}
