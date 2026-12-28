import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { openCount } from '@/lib/duplicates/server'
import { canDecide, listPairs } from '@/lib/duplicates/review'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STATUSES = ['open', 'merged', 'not_duplicate'] as const

// Duplicate pairs to review (any member can look).
export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const url = new URL(request.url)
    const kind = url.searchParams.get('kind')
    const status = url.searchParams.get('status')
    const contact = url.searchParams.get('contact')
    const lead = url.searchParams.get('lead')
    const db = supabaseAdmin()
    const pairs = await listPairs(db, ctx, {
      kind: kind === 'contact' || kind === 'lead' ? kind : null,
      status: STATUSES.find((s) => s === status) ?? 'open',
      contactId: contact && UUID.test(contact) ? contact : null,
      leadId: lead && UUID.test(lead) ? lead : null,
      includeSnoozed: url.searchParams.get('snoozed') === '1' || !!contact || !!lead,
    })
    return NextResponse.json({
      pairs: pairs.map((p) => ({ ...p, can_decide: canDecide(ctx, p) })),
      open: await openCount(db, ctx.accountId),
      can_scan: hasMinRole(ctx.role, 'admin'),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
