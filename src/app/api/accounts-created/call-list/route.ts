import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { parseSignupQuery } from '@/lib/accounts-created/core'
import { loadCallList } from '@/lib/accounts-created/server'

// The people in the Accounts created view who have a phone number, for
// "Call everyone here". Same filters as /api/accounts-created. Agents and up.
export async function GET(request: Request) {
  try {
    const ctx = await requirePermission('page.accounts_created')
    if (!hasMinRole(ctx.role, 'agent')) {
      return NextResponse.json({ error: 'Only agents and above can make calls' }, { status: 403 })
    }
    const q = parseSignupQuery(new URL(request.url).searchParams)
    return NextResponse.json(await loadCallList(supabaseAdmin(), ctx.accountId, q))
  } catch (err) {
    return toErrorResponse(err)
  }
}
