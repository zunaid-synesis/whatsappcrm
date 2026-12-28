import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { leadScopeOf } from '@/lib/leads/visibility'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { contactInAccount, loadCustomerLead, loadNotes } from '@/lib/customer/server'
import { defaultStageNames } from '@/lib/leads/stage-names'

// The customer card: their lead (stage, source, answers, owner, follow-up), the stages and the notes.
export async function GET(_request: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const ctx = await getPermissionContext()
    const { accountId } = ctx
    const { contactId } = await params
    const db = supabaseAdmin()
    if (!(await contactInAccount(db, accountId, contactId))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const [lead, notes, tags] = await Promise.all([
      loadCustomerLead(db, accountId, contactId, await defaultStageNames(), leadScopeOf(ctx)),
      loadNotes(db, contactId),
      db.from('contact_tags').select('tags(id, name, color)').eq('contact_id', contactId),
    ])
    const tagList = ((tags.data ?? []) as unknown as { tags: { id: string; name: string; color: string } | null }[]).map((t) => t.tags).filter(Boolean)
    return NextResponse.json({ ...lead, notes, tags: tagList })
  } catch (err) {
    return toErrorResponse(err)
  }
}
