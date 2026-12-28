import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { hasMinRole } from '@/lib/auth/roles'
import { withPermissions, can, getPermissionContext } from '@/lib/auth/permissions-server'
import { canSeeLead, leadScopeOf, scopeLeads } from '@/lib/leads/visibility'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { LEAD_COLUMNS, LEAD_SOURCES, cleanLeadInput, type LeadSource } from '@/lib/leads/core'
import { createLead, loadStages } from '@/lib/leads/server'
import { defaultStageNames } from '@/lib/leads/stage-names'
import { isMember } from '@/lib/leads/access'
import { fillContactFromLead, loadAccountContact } from '@/lib/leads/link'
import { addDays, isValidTimeZone, localDate, zonedToUtc } from '@/lib/calendar/tz'

const UUID = /^[0-9a-f-]{36}$/i
const PAGE = 50

// Leads list. Filters: stage, source, owner (me | none | <user id>), q, follow (overdue | today | upcoming), sort, offset.
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const { accountId, userId } = ctx
    const url = new URL(request.url)
    const p = url.searchParams
    const db = supabaseAdmin()
    let query = scopeLeads(db.from('leads').select(LEAD_COLUMNS, { count: 'exact' }).eq('account_id', accountId), leadScopeOf(ctx))

    const stage = p.get('stage')
    if (stage && UUID.test(stage)) query = query.eq('stage_id', stage)
    const source = p.get('source')
    if (source && LEAD_SOURCES.includes(source as LeadSource)) query = query.eq('source', source)
    const owner = p.get('owner')
    if (owner === 'me') query = query.eq('owner_id', userId)
    else if (owner === 'none') query = query.is('owner_id', null)
    else if (owner && UUID.test(owner)) query = query.eq('owner_id', owner)

    const follow = p.get('follow')
    const now = new Date()
    const tzParam = p.get('tz')
    const tz = isValidTimeZone(tzParam) ? tzParam : 'UTC'
    const dayEnd = new Date(zonedToUtc(addDays(localDate(now.getTime(), tz), 1), '00:00', tz))
    if (follow === 'overdue') query = query.lt('follow_up_at', now.toISOString())
    else if (follow === 'today') query = query.lt('follow_up_at', dayEnd.toISOString())
    else if (follow === 'upcoming') query = query.gte('follow_up_at', now.toISOString())

    const q = (p.get('q') ?? '').replace(/[,()*%\\]/g, ' ').trim().slice(0, 80)
    if (q) query = query.or(['name', 'phone', 'email', 'company'].map((c) => `${c}.ilike.%${q}%`).join(','))

    const sort = p.get('sort')
    // Follow-up filters read best soonest-first.
    if (sort === 'follow_up' || (!sort && follow)) query = query.order('follow_up_at', { ascending: true, nullsFirst: false })
    else if (sort === 'activity') query = query.order('last_activity_at', { ascending: false })
    else query = query.order('created_at', { ascending: false })

    const offset = Math.max(0, Math.min(Number(p.get('offset')) || 0, 100_000))
    const limit = p.get('board') === '1' ? 500 : PAGE
    const { data, count, error } = await query.range(offset, offset + limit - 1)
    if (error) throw error
    return NextResponse.json({ leads: data ?? [], total: count ?? 0, next: offset + limit < (count ?? 0) ? offset + limit : null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Add a lead by hand. 409 with the existing lead when the person is already a lead (unless force).
export async function POST(request: Request) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { accountId, userId, role } = ctx
    const limit = checkRateLimit(`lead-add:${userId}`, { limit: 60, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanLeadInput(body)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const db = supabaseAdmin()

    let ownerId: string | null = null
    if (body?.owner === 'me') ownerId = userId
    else if (typeof body?.owner === 'string' && UUID.test(body.owner)) {
      if (!hasMinRole(role, 'admin') && !can(ctx, 'leads.assign') && body.owner !== userId) return NextResponse.json({ error: 'Only admins and team leads can assign leads to others.' }, { status: 403 })
      if (!(await isMember(db, accountId, body.owner))) return NextResponse.json({ error: 'Unknown team member.' }, { status: 400 })
      ownerId = body.owner
    }
    // CC2: a member who sees only their own leads keeps what they add.
    const scope = leadScopeOf(ctx)
    if (!scope.all && !can(ctx, 'leads.assign')) ownerId = userId
    // From a chat: tie the lead to that chat's contact, whatever number was typed.
    let contact: Awaited<ReturnType<typeof loadAccountContact>> = null
    if (body?.contact_id !== undefined && body?.contact_id !== null) {
      if (typeof body.contact_id !== 'string' || !UUID.test(body.contact_id)) return NextResponse.json({ error: 'Invalid contact' }, { status: 400 })
      contact = await loadAccountContact(db, accountId, body.contact_id)
      if (!contact) return NextResponse.json({ error: 'Unknown contact.' }, { status: 400 })
    }
    const stages = await loadStages(db, accountId, await defaultStageNames())
    const stageId = typeof body?.stage_id === 'string' && stages.some((s) => s.id === body.stage_id) ? body.stage_id : null
    const result = await createLead(db, {
      accountId,
      userId,
      actingUserId: userId,
      input: clean.lead,
      contactId: contact?.id,
      source: 'manual',
      stageId,
      ownerId,
      stages,
      onDuplicate: body?.force === true ? 'new' : 'skip',
    })
    if (result.status === 'skipped') {
      // Don't show someone else's lead to a member who can't see it.
      const visible = result.lead && canSeeLead(scope, result.lead)
      return NextResponse.json(
        { error: visible ? 'This person is already a lead.' : 'This person is already a lead, assigned to a teammate. Ask your team lead.', duplicate: visible ? result.lead : null },
        { status: 409 },
      )
    }
    if (contact && result.lead) await fillContactFromLead(db, contact, clean.lead)
    return NextResponse.json({ lead: result.lead }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
