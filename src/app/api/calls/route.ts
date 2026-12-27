import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { CALL_COLUMNS } from '@/lib/calls/server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Call history: ?lead_id= or ?contact_id= (newest first, 50), or
 * ?pending=1 for my newest call still waiting for its outcome (last 12h).
 */
export async function GET(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount()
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
      return NextResponse.json({ call: { ...data, contact_name: contactName } })
    }
    const lead = p.get('lead_id')
    const contact = p.get('contact_id')
    if (lead && UUID.test(lead)) q = q.eq('lead_id', lead)
    else if (contact && UUID.test(contact)) q = q.eq('contact_id', contact)
    else return NextResponse.json({ error: 'lead_id or contact_id is required' }, { status: 400 })
    const { data, error } = await q.order('started_at', { ascending: false }).limit(50)
    if (error) throw error
    return NextResponse.json({ calls: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
