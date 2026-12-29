import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { can, withPermissions } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { isUuid } from '@/lib/filters/core'
import { createLead, loadStages } from '@/lib/leads/server'
import { defaultStageNames } from '@/lib/leads/stage-names'

// Make a lead from an app user (so they can be called or emailed and the work is logged).
// The lead is yours; if a lead for this person already exists, the app user is linked to it.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    if (!can(ctx, 'app_users.view')) return NextResponse.json({ error: 'You do not have access to app users.' }, { status: 403 })
    const { accountId, userId } = ctx
    const limit = checkRateLimit(`app-user-lead:${userId}`, { limit: 60, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: u } = await db.from('app_users').select('id, external_id, name, email, phone, lead_id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!u) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (u.lead_id) {
      const { data: lead } = await db.from('leads').select('id, contact_id, email').eq('id', u.lead_id).maybeSingle()
      if (lead) return NextResponse.json({ lead, created: false })
    }
    if (!u.phone && !u.email) return NextResponse.json({ error: 'This app user has no phone or email.' }, { status: 400 })
    const stages = await loadStages(db, accountId, await defaultStageNames())
    const result = await createLead(db, {
      accountId,
      userId,
      actingUserId: userId,
      input: { name: u.name, phone: u.phone, email: u.email, company: null, answers: {}, value: null, currency: null, follow_up_at: null },
      source: 'app',
      sourceDetail: 'App users',
      ownerId: userId,
      stages,
      onDuplicate: 'skip',
      roundRobin: false,
    })
    if (result.status === 'exists' || !result.lead) return NextResponse.json({ error: 'Could not make the lead. Try again.' }, { status: 409 })
    const lead = result.lead
    await db.from('app_users').update({ lead_id: lead.id, link_method: 'manual' }).eq('id', u.id)
    if (!lead.app_user_id) await db.from('leads').update({ app_user_id: u.external_id }).eq('id', lead.id).is('app_user_id', null)
    return NextResponse.json({ lead: { id: lead.id, contact_id: lead.contact_id, email: lead.email }, created: result.status === 'created' })
  } catch (err) {
    return toErrorResponse(err)
  }
}
