import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { withPermissions } from '@/lib/auth/permissions-server'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { logLeadEvent } from '@/lib/leads/server'

// Add a note to a lead's history.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { accountId, userId } = ctx
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as { body?: unknown } | null
    const text = typeof body?.body === 'string' ? body.body.trim() : ''
    if (!text || text.length > 5000) return NextResponse.json({ error: 'Write a note (up to 5000 characters).' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: lead } = await db.from('leads').select('id, contact_id, owner_id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!lead || !canSeeLead(leadScopeOf(ctx), { owner_id: (lead.owner_id as string | null) ?? null })) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // With a contact, the note is the customer's note (shown in the chat too).
    if (lead.contact_id) {
      const { error } = await db.from('contact_notes').insert({ contact_id: lead.contact_id, account_id: accountId, user_id: userId, note_text: text, lead_id: id, source: 'lead' })
      if (error) throw error
    } else {
      await logLeadEvent(db, { leadId: id, accountId, userId, kind: 'note', body: text })
    }
    const now = new Date().toISOString()
    await db.from('leads').update({ last_activity_at: now }).eq('id', id)
    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
