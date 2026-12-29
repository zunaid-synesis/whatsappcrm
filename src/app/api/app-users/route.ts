import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { parseListQuery } from '@/lib/app-users/core'
import { loadAppUserList } from '@/lib/app-users/list'

// App users: every account created in your app. Needs "View app users".
export async function GET(request: Request) {
  try {
    const ctx = await requirePermission('app_users.view')
    const q = parseListQuery(new URL(request.url).searchParams)
    return NextResponse.json(await loadAppUserList(supabaseAdmin(), ctx.accountId, q))
  } catch (err) {
    return toErrorResponse(err)
  }
}
