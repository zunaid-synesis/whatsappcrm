import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { DEFAULT_CALLING, formatNumber, hasCallableNumber } from '@/lib/calling/calling'
import { sendCallRequest } from '@/lib/calling/integration'
import { decrypt } from '@/lib/whatsapp/encryption'
import { leadForContact } from '@/lib/calls/server'
import { credentialsFor } from '@/lib/phone-connections/server'
import { can, withPermissions } from '@/lib/auth/permissions-server'

// An agent clicked "Call". The softphone link itself opens in the
// browser; this route (1) asks the phone-system integration to place
// the call when one is set up, and (2) records the call (linked to the
// contact's lead) so the after-call card can log its outcome. The note
// on the contact is written when the call is logged (lib/calls/server).
//
// Send contact_id, or app_user_id for someone from Accounts created
// (they may have no contact yet; the call is then kept on the app user).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const METHODS = ['softphone', 'phone', 'copy', 'integration'] as const
type Method = (typeof METHODS)[number]

export async function POST(request: Request) {
  try {
    const actx = await requireRole('agent')
    const { accountId, userId } = actx
    const limit = checkRateLimit(`call:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const contactIdIn = body?.contact_id ?? null
    const appUserIdIn = body?.app_user_id ?? null
    const conversationId = body?.conversation_id ?? null
    const leadIdIn = body?.lead_id ?? null
    const method = body?.method as Method
    const byContact = typeof contactIdIn === 'string' && UUID.test(contactIdIn)
    const byAppUser = typeof appUserIdIn === 'string' && UUID.test(appUserIdIn)
    if (byContact === byAppUser) {
      return NextResponse.json({ error: 'contact_id or app_user_id is required' }, { status: 400 })
    }
    if (conversationId !== null && (typeof conversationId !== 'string' || !UUID.test(conversationId))) {
      return NextResponse.json({ error: 'Bad conversation_id' }, { status: 400 })
    }
    if (!METHODS.includes(method)) return NextResponse.json({ error: 'Bad method' }, { status: 400 })
    if (leadIdIn !== null && (typeof leadIdIn !== 'string' || !UUID.test(leadIdIn))) {
      return NextResponse.json({ error: 'Bad lead_id' }, { status: 400 })
    }

    const db = supabaseAdmin()
    // Who is being called: a contact, or a person from Accounts created.
    let contact: { id: string | null; name: string | null; phone: string | null } | null = null
    let appUserId: string | null = null
    let appUserLead: string | null = null
    if (byAppUser) {
      if (!can(await withPermissions(actx), 'page.accounts_created')) {
        return NextResponse.json({ error: 'You do not have access to Accounts created' }, { status: 403 })
      }
      const { data: u } = await db
        .from('app_users')
        .select('id, name, email, phone, lead_id')
        .eq('id', appUserIdIn as string)
        .eq('account_id', accountId)
        .maybeSingle()
      if (u) {
        appUserId = u.id as string
        appUserLead = (u.lead_id as string | null) ?? null
        // Linked to a lead: the call note goes on that lead's contact.
        let linkedContact: string | null = null
        if (appUserLead) {
          const { data: l } = await db.from('leads').select('contact_id').eq('id', appUserLead).eq('account_id', accountId).maybeSingle()
          linkedContact = (l?.contact_id as string | null) ?? null
        }
        contact = { id: linkedContact, name: (u.name as string | null) ?? (u.email as string | null) ?? null, phone: (u.phone as string | null) ?? null }
      }
    }
    const [{ data: contactRow }, { data: settings }, { data: me }] = await Promise.all([
      byContact
        ? db.from('contacts').select('id, name, phone').eq('id', contactIdIn as string).eq('account_id', accountId).maybeSingle()
        : Promise.resolve({ data: null }),
      db
        .from('account_calling')
        .select('enabled, number_format, dial_prefix, integration_enabled, integration_url, integration_secret, log_calls')
        .eq('account_id', accountId)
        .maybeSingle(),
      db.from('profiles').select('full_name, email, phone_extension').eq('user_id', userId).maybeSingle(),
    ])
    if (byContact && contactRow) contact = contactRow as { id: string; name: string | null; phone: string | null }
    if (!contact) return NextResponse.json({ error: byAppUser ? 'Person not found' : 'Contact not found' }, { status: 404 })
    if (!hasCallableNumber(contact.phone)) {
      return NextResponse.json({ error: 'This contact has no phone number' }, { status: 400 })
    }
    const phone = contact.phone as string
    const s = { ...DEFAULT_CALLING, ...(settings ?? {}) }
    if (!s.enabled) return NextResponse.json({ error: 'Calling is turned off for this workspace' }, { status: 403 })

    // The call's id is fixed now so the phone system can send it back with its call events.
    const callId = crypto.randomUUID()
    let integration: { ok: boolean; error?: string } | null = null
    if (method === 'integration') {
      if (!settings?.integration_enabled || !settings.integration_url || !settings.integration_secret) {
        return NextResponse.json({ error: 'The phone-system integration is not set up' }, { status: 400 })
      }
      let secret: string
      try {
        secret = decrypt(settings.integration_secret)
      } catch {
        return NextResponse.json({ error: 'The integration secret could not be read; generate a new one' }, { status: 500 })
      }
      const result = await sendCallRequest(settings.integration_url, secret, {
        event: 'call.requested',
        crm_call_id: callId,
        requested_at: new Date().toISOString(),
        number: formatNumber(phone, s),
        contact: { id: contact.id, name: contact.name ?? null },
        app_user_id: appUserId,
        agent: {
          id: userId,
          name: me?.full_name ?? null,
          email: me?.email ?? null,
          extension: me?.phone_extension ?? null,
          connection: await credentialsFor(db, accountId, userId),
        },
        conversation_id: conversationId as string | null,
      })
      integration = result.ok ? { ok: true } : { ok: false, error: result.error }
    }

    if (integration && !integration.ok) {
      return NextResponse.json({ ok: false, error: integration.error }, { status: 502 })
    }
    if (method === 'copy') return NextResponse.json({ ok: true })

    // The lead this call is about: the one it was started from, else the
    // contact's newest open lead.
    let leadId: string | null = null
    if (leadIdIn) {
      const { data: lead } = await db.from('leads').select('id').eq('id', leadIdIn).eq('account_id', accountId).maybeSingle()
      leadId = (lead?.id as string | undefined) ?? null
    }
    leadId ??= appUserLead
    if (!leadId && contact.id) leadId = await leadForContact(db, accountId, contact.id)
    const row = {
        id: callId,
        account_id: accountId,
        user_id: userId,
        contact_id: contact.id,
        app_user_id: appUserId,
        lead_id: leadId,
        conversation_id: conversationId as string | null,
        method,
        number: formatNumber(phone, s).slice(0, 40),
    }
    let { data: call, error: callError } = await db.from('calls').insert(row).select('id').single()
    // A call event from the phone system got here first and made the row: fill in the rest.
    if (callError?.code === '23505') {
      const rest: Partial<typeof row> = { ...row }
      delete rest.id
      delete rest.account_id
      ;({ data: call, error: callError } = await db.from('calls').update(rest).eq('id', callId).eq('account_id', accountId).select('id').single())
    }
    if (callError) console.warn('[calls] could not record call:', callError.message)
    return NextResponse.json({ ok: true, call_id: call?.id ?? null, lead_id: leadId, contact_name: contact.name ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}
