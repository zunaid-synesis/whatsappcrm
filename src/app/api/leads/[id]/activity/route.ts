import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { leadActivity } from '@/lib/data-sources/server'

const UUID = /^[0-9a-f-]{36}$/i

// A lead's app activity fields (Mixpanel / webhook).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: lead } = await db.from('leads').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!lead) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(await leadActivity(db, accountId, id))
  } catch (err) {
    return toErrorResponse(err)
  }
}
