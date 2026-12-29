import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { can, getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isValidTimeZone, addDays, zonedToUtc } from '@/lib/calendar/tz'
import { LOG_PAGE, parseLogFilters } from '@/lib/calls/activity'
import { leadLabel } from '@/lib/leads/core'
import { callScopeOf, scopeCalls } from '@/lib/leads/visibility'

const COLUMNS = 'id, user_id, contact_id, lead_id, number, direction, outcome, outcome_label, connected, note, started_at, logged_at, duration_seconds, recording_url, recording_path'

/**
 * CC6 call activity log: every call I may see, newest first, with filters
 * (?from=&to= days in &tz, agent, outcome|none, direction, recording=1,
 * unlogged=1, q= number / name) and ?offset= paging.
 */
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const scope = callScopeOf(ctx)
    const p = new URL(request.url).searchParams
    const f = parseLogFilters(p)
    const tz = isValidTimeZone(p.get('tz')) ? (p.get('tz') as string) : 'UTC'
    const offset = Math.max(0, Math.min(Number(p.get('offset')) || 0, 50_000))
    const db = supabaseAdmin()

    let q = scopeCalls(db.from('calls').select(COLUMNS, { count: 'exact' }).eq('account_id', ctx.accountId), scope)
    if (f.from) q = q.gte('started_at', new Date(zonedToUtc(f.from, '00:00', tz)).toISOString())
    if (f.to) q = q.lt('started_at', new Date(zonedToUtc(addDays(f.to, 1), '00:00', tz)).toISOString())
    if (f.agent === 'me') q = q.eq('user_id', ctx.userId)
    else if (f.agent && scope.all) q = q.eq('user_id', f.agent)
    if (f.outcome === 'none') q = q.is('outcome', null)
    else if (f.outcome) q = q.eq('outcome', f.outcome)
    if (f.direction === 'inbound') q = q.eq('direction', 'inbound')
    else if (f.direction === 'outbound') q = q.or('direction.is.null,direction.eq.outbound')
    if (f.recording) q = q.or('recording_path.not.is.null,recording_url.not.is.null')
    if (f.unlogged) q = q.is('logged_at', null)
    if (f.unreviewed) {
      const { data: done } = await db.from('call_reviews').select('call_id').eq('account_id', ctx.accountId).order('created_at', { ascending: false }).limit(2000)
      if (done?.length) q = q.not('id', 'in', `(${done.map((r) => r.call_id).join(',')})`)
    }
    if (f.q) {
      // Number, or the name of a contact / lead.
      const like = `%${f.q}%`
      const [{ data: contacts }, { data: leads }] = await Promise.all([
        db.from('contacts').select('id').eq('account_id', ctx.accountId).ilike('name', like).limit(200),
        db.from('leads').select('id').eq('account_id', ctx.accountId).or(`name.ilike.${like},company.ilike.${like}`).limit(200),
      ])
      const ors = [`number.ilike.${like}`]
      if (contacts?.length) ors.push(`contact_id.in.(${contacts.map((c) => c.id).join(',')})`)
      if (leads?.length) ors.push(`lead_id.in.(${leads.map((l) => l.id).join(',')})`)
      q = q.or(ors.join(','))
    }
    const { data, count, error } = await q.order('started_at', { ascending: false }).range(offset, offset + LOG_PAGE - 1)
    if (error) throw error
    const calls = (data ?? []) as {
      id: string
      user_id: string | null
      contact_id: string | null
      lead_id: string | null
      recording_url: string | null
      recording_path: string | null
      [k: string]: unknown
    }[]

    const leadIds = [...new Set(calls.map((c) => c.lead_id).filter(Boolean))] as string[]
    const contactIds = [...new Set(calls.map((c) => c.contact_id).filter(Boolean))] as string[]
    const callIds = calls.map((c) => c.id)
    const [leads, contacts, reviews] = await Promise.all([
      leadIds.length ? db.from('leads').select('id, name, phone, email, company').in('id', leadIds) : Promise.resolve({ data: [] }),
      contactIds.length ? db.from('contacts').select('id, name').in('id', contactIds) : Promise.resolve({ data: [] }),
      callIds.length ? db.from('call_reviews').select('call_id, total, max_total, agent_id').in('call_id', callIds) : Promise.resolve({ data: [] }),
    ])
    const leadName = new Map(((leads.data ?? []) as { id: string; name: string | null; phone: string | null; email: string | null; company: string | null }[]).map((l) => [l.id, leadLabel(l)]))
    const contactName = new Map(((contacts.data ?? []) as { id: string; name: string | null }[]).map((c) => [c.id, c.name]))
    const reviewOf = new Map(((reviews.data ?? []) as { call_id: string; total: number; max_total: number; agent_id: string | null }[]).map((r) => [r.call_id, r]))
    const qa = can(ctx, 'calls.qa')

    return NextResponse.json({
      calls: calls.map(({ recording_url, recording_path, ...c }) => {
        const review = reviewOf.get(c.id)
        const mine = c.user_id === ctx.userId
        return {
          ...c,
          lead_name: c.lead_id ? leadName.get(c.lead_id) ?? null : null,
          contact_name: c.contact_id ? contactName.get(c.contact_id) ?? null : null,
          has_recording: !!(recording_url || recording_path),
          can_play: !!(recording_url || recording_path) && (qa || mine),
          review: review && (qa || mine) ? { total: review.total, max_total: review.max_total } : null,
        }
      }),
      total: count ?? 0,
      next: offset + LOG_PAGE < (count ?? 0) ? offset + LOG_PAGE : null,
      all: scope.all,
      qa,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
