import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { LEAD_COLUMNS } from '@/lib/leads/core'
import { canEditLead } from '@/lib/leads/access'
import { canSeeLead, leadScopeOf } from '@/lib/leads/visibility'
import { withPermissions, can } from '@/lib/auth/permissions-server'
import { fillContactFromLead, loadAccountContact } from '@/lib/leads/link'

const UUID = /^[0-9a-f-]{36}$/i

// Link an existing lead to a chat's contact (when the automatic match
// missed it, e.g. the customer gave a different number on the form).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await withPermissions(await requireRole('agent'))
    const { accountId, userId, role } = ctx
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as { contact_id?: unknown } | null
    const contactId = typeof body?.contact_id === 'string' ? body.contact_id : ''
    if (!UUID.test(contactId)) return NextResponse.json({ error: 'Invalid contact' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: lead } = await db.from('leads').select('id, owner_id, contact_id, phone, email, company').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!lead || !canSeeLead(leadScopeOf(ctx), { owner_id: (lead.owner_id as string | null) ?? null })) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!canEditLead(role, userId, (lead.owner_id as string | null) ?? null, can(ctx, 'leads.assign'))) {
      return NextResponse.json({ error: 'Only the lead owner or an admin or team lead can link this lead.' }, { status: 403 })
    }
    const contact = await loadAccountContact(db, accountId, contactId)
    if (!contact) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const now = new Date().toISOString()
    const { data: updated, error } = await db
      .from('leads')
      .update({ contact_id: contactId, last_activity_at: now })
      .eq('id', id)
      .select(LEAD_COLUMNS)
      .single()
    if (error) throw error
    await fillContactFromLead(db, contact, {
      phone: (lead.phone as string | null) ?? null,
      email: (lead.email as string | null) ?? null,
      company: (lead.company as string | null) ?? null,
    })
    return NextResponse.json({ lead: updated, moved_from: lead.contact_id && lead.contact_id !== contactId ? lead.contact_id : null })
  } catch (err) {
    return toErrorResponse(err)
  }
}
