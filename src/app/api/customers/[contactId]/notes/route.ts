import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { contactInAccount } from '@/lib/customer/server'
import { NOTE_COLUMNS, cleanNoteText } from '@/lib/customer/core'

// Add a note about a customer (from the chat, the contact page or a lead).
export async function POST(request: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { contactId } = await params
    const body = (await request.json().catch(() => null)) as { text?: unknown; lead_id?: unknown; pinned?: unknown } | null
    const text = cleanNoteText(body?.text)
    if (!text) return NextResponse.json({ error: 'Write a note (up to 5000 characters).' }, { status: 400 })
    const db = supabaseAdmin()
    if (!(await contactInAccount(db, accountId, contactId))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    let leadId: string | null = null
    if (typeof body?.lead_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.lead_id)) {
      const { data: lead } = await db.from('leads').select('id').eq('id', body.lead_id).eq('account_id', accountId).eq('contact_id', contactId).maybeSingle()
      leadId = (lead?.id as string | undefined) ?? null
    }
    const { data, error } = await db
      .from('contact_notes')
      .insert({ contact_id: contactId, account_id: accountId, user_id: userId, note_text: text, lead_id: leadId, source: leadId ? 'lead' : 'chat', pinned: body?.pinned === true })
      .select(NOTE_COLUMNS)
      .single()
    if (error) throw error
    if (leadId) await db.from('leads').update({ last_activity_at: new Date().toISOString() }).eq('id', leadId)
    return NextResponse.json({ note: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
