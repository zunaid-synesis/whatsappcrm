import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { can, getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { isUuid } from '@/lib/filters/core'
import { appUserForContact, appUserForLead } from '@/lib/app-users/contact-match'

// The sign-up (app user) behind a chat or a lead: ?contact_id= or ?lead_id=.
// Matched by a linked lead, then phone number, then email. People who can't
// see App users or Accounts created get { match: null }.
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    if (!can(ctx, 'app_users.view') && !can(ctx, 'page.accounts_created')) return NextResponse.json({ match: null })
    const p = new URL(request.url).searchParams
    const contactId = p.get('contact_id')
    const leadId = p.get('lead_id')
    const db = supabaseAdmin()
    if (leadId && isUuid(leadId)) return NextResponse.json({ match: await appUserForLead(db, ctx.accountId, leadId) })
    if (contactId && isUuid(contactId)) return NextResponse.json({ match: await appUserForContact(db, ctx.accountId, contactId) })
    return NextResponse.json({ error: 'contact_id or lead_id is required' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
