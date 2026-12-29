import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { requirePermission } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { toIso } from '@/lib/app-users/core'
import { loadAppUser } from '@/lib/app-users/list'

// One app user for the side panel: profile, linked lead, activity (50 at a time; ?before=<time> for older).
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requirePermission('app_users.view')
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
