import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isValidTimeZone } from '@/lib/calendar/tz'
import { parseOverviewRange } from '@/lib/dashboard/overview'
import { leadsOverview, periodBuckets, type CallRow, type LeadRow, type StageRow } from '@/lib/dashboard/leads'
import { loadStages } from '@/lib/leads/server'
import { defaultStageNames } from '@/lib/leads/stage-names'
import { callScopeOf, leadScopeOf, scopeCalls, scopeLeads } from '@/lib/leads/visibility'

const UUID = /^[0-9a-f-]{36}$/i
const CAP = 20_000

// CC14: Leads dashboard. ?range=1|7|30|90 &tz= &agent=<user id> (only for those who see all leads).
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const { accountId } = ctx
    const p = new URL(request.url).searchParams
    const days = parseOverviewRange(p.get('range'))
    const tzIn = p.get('tz') ?? 'UTC'
    const tz = isValidTimeZone(tzIn) ? tzIn : 'UTC'
    const leadScope = leadScopeOf(ctx)
    const callScope = callScopeOf(ctx)
    // An agent picker narrows to one person; own-only members are already narrowed.
    const agentParam = p.get('agent')
    const agent = leadScope.all && agentParam && UUID.test(agentParam) ? agentParam : null
    const now = Date.now()
    const { prevStart } = periodBuckets(days, tz, now)
    const db = supabaseAdmin()

    const leads: LeadRow[] = []
    for (let from = 0; from < CAP; from += 1000) {
      let q = scopeLeads(
        db.from('leads').select('id, owner_id, stage_id, source, deal_id, follow_up_at, stage_changed_at, last_activity_at, created_at').eq('account_id', accountId),
        leadScope,
      )
      if (agent) q = q.eq('owner_id', agent)
      const { data, error } = await q.order('created_at', { ascending: false }).range(from, from + 999)
      if (error) throw error
      leads.push(...((data ?? []) as LeadRow[]))
      if (!data || data.length < 1000) break
    }

    const calls: CallRow[] = []
    for (let from = 0; from < CAP; from += 1000) {
      let q = db.from('calls').select('user_id, lead_id, connected, started_at').eq('account_id', accountId).gte('started_at', new Date(prevStart).toISOString())
      if (agent) q = q.eq('user_id', agent)
      else q = scopeCalls(q, callScope)
      const { data, error } = await q.range(from, from + 999)
      if (error) throw error
      calls.push(...((data ?? []) as CallRow[]))
      if (!data || data.length < 1000) break
    }

    const stages = (await loadStages(db, accountId, await defaultStageNames())) as StageRow[]

    // Recent lead history: everyone's, or only on leads this view covers.
    const narrowed = agent !== null || !leadScope.all
    const ids = leads.slice(0, 500).map((l) => l.id)
    const { data: events } = narrowed && !ids.length
      ? { data: [] }
      : await (narrowed
          ? db.from('lead_events').select('id, lead_id, user_id, kind, from_value, to_value, created_at').eq('account_id', accountId).in('lead_id', ids)
          : db.from('lead_events').select('id, lead_id, user_id, kind, from_value, to_value, created_at').eq('account_id', accountId)
        )
          .in('kind', ['created', 'stage', 'owner', 'converted', 'note', 'call'])
          .order('created_at', { ascending: false })
          .limit(15)
    const eventLeadIds = [...new Set((events ?? []).map((e) => e.lead_id as string))]
    const { data: names } = eventLeadIds.length
      ? await db.from('leads').select('id, name, phone').in('id', eventLeadIds)
      : { data: [] }
    const nameOf = new Map((names ?? []).map((l) => [l.id as string, (l.name as string | null) || (l.phone as string | null) || null]))

    return NextResponse.json({
      ...leadsOverview(leads, stages, calls, { days, tz, now }),
      recent: (events ?? []).map((e) => ({ ...e, lead_name: nameOf.get(e.lead_id as string) ?? null })),
      seesAll: leadScope.all,
      agent,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
