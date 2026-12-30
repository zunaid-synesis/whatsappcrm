import { NextResponse } from 'next/server'
import { ForbiddenError, toErrorResponse } from '@/lib/auth/account'
import { can, getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { toIso } from '@/lib/app-users/core'
import { loadAppUser } from '@/lib/app-users/list'

// One app user for the side panel: profile, linked lead, activity (50 at a time; ?before=<time> for older).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Opened from App users or from Accounts created.
    const ctx = await getPermissionContext()
    if (!can(ctx, 'app_users.view') && !can(ctx, 'page.accounts_created')) throw new ForbiddenError("You don't have permission to do this.")
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const before = toIso(new URL(request.url).searchParams.get('before'))
    const out = await loadAppUser(supabaseAdmin(), ctx.accountId, id, before)
    if (!out) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(out)
  } catch (err) {
    return toErrorResponse(err)
  }
}
