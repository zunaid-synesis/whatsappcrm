import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { callScopeOf, leadScopeOf } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { contactInAccount, loadTimeline } from '@/lib/customer/server'
import { isValidTimeZone } from '@/lib/calendar/tz'

// Everything that happened with this customer, newest first.
export async function GET(request: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const ctx = await getPermissionContext()
    const { accountId } = ctx
    const { contactId } = await params
    const tzRaw = new URL(request.url).searchParams.get('tz') ?? 'UTC'
    const tz = isValidTimeZone(tzRaw) ? tzRaw : 'UTC'
    const db = supabaseAdmin()
    if (!(await contactInAccount(db, accountId, contactId))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ items: await loadTimeline(db, accountId, contactId, tz, { leads: leadScopeOf(ctx), calls: callScopeOf(ctx) }) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
