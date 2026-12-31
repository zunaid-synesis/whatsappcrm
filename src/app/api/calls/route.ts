import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { callScopeOf, canSeeLead, leadScopeOf, scopeCalls } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { CALL_COLUMNS } from '@/lib/calls/server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Call history: ?lead_id= or ?contact_id= (newest first, 50), or
 * ?pending=1 for my newest call still waiting for its outcome (last 12h).
 */
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const { accountId, userId } = ctx
    const p = new URL(request.url).searchParams
    const db = supabaseAdmin()
    let q = db.from('calls').select(CALL_COLUMNS).eq('account_id', accountId)
    if (p.get('pending') === '1') {
      const { data } = await q
        .eq('user_id', userId)
        .is('logged_at', null)
        .gte('started_at', new Date(Date.now() - 12 * 3600_000).toISOString())
        .order('started_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (!data) return NextResponse.json({ call: null })
      let contactName: string | null = null
      if (data.contact_id) {
        const { data: c } = await db.from('contacts').select('name').eq('id', data.contact_id).maybeSingle()
        contactName = (c?.name as string | null) ?? null
      }
      if (!contactName) {
        // A call to someone from Accounts created with no contact yet.
        const { data: au } = await db.from('calls').select('app_users(name, email)').eq('id', data.id).maybeSingle()
        const person = (au as { app_users?: { name: string | null; email: string | null } | null } | null)?.app_users
        contactName = person?.name ?? person?.email ?? null
      }
      const { recording_url, recording_path, ...rest } = data as typeof data & { recording_url?: string | null; recording_path?: string | null }
      return NextResponse.json({ call: { ...rest, contact_name: contactName, has_recording: !!(recording_url || recording_path) } })
    }
    const lead = p.get('lead_id')
    const contact = p.get('contact_id')
    if (lead && UUID.test(lead)) {
      // CC2: a lead you can see shows all its calls; otherwise nothing.
      const { data: l } = await db.from('leads').select('owner_id').eq('id', lead).eq('account_id', accountId).maybeSingle()
      if (!l || !canSeeLead(leadScopeOf(ctx), { owner_id: (l.owner_id as string | null) ?? null })) return NextResponse.json({ calls: [] })
      q = q.eq('lead_id', lead)
    } else if (contact && UUID.test(contact)) q = scopeCalls(q.eq('contact_id', contact), callScopeOf(ctx))
    else return NextResponse.json({ error: 'lead_id or contact_id is required' }, { status: 400 })
    const { data, error } = await q.order('started_at', { ascending: false }).limit(50)
    if (error) throw error
    // Recording links go only through /api/calls/<id>/recording (agent or calls.qa).
    return NextResponse.json({
      calls: ((data ?? []) as { recording_url?: string | null; recording_path?: string | null }[]).map(({ recording_url, recording_path, ...c }) => ({ ...c, has_recording: !!(recording_url || recording_path) })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
