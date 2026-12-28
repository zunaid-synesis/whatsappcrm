import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { EMAIL_COLUMNS } from '@/lib/email/core'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// One contact's emails, oldest first (the newest 200).
export async function GET(_request: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const { accountId } = await getCurrentAccount()
    const { contactId } = await params
    if (!UUID.test(contactId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: contact } = await db.from('contacts').select('id, name, email, phone, company').eq('id', contactId).eq('account_id', accountId).maybeSingle()
    if (!contact) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data, error } = await db
      .from('emails')
      .select(EMAIL_COLUMNS)
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw error
    return NextResponse.json({ contact, emails: (data ?? []).reverse() })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Mark the contact's received emails as read.
export async function PATCH(_request: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const { accountId } = await getCurrentAccount()
    const { contactId } = await params
    if (!UUID.test(contactId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { error } = await supabaseAdmin()
      .from('emails')
      .update({ read_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .eq('direction', 'in')
      .is('read_at', null)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
