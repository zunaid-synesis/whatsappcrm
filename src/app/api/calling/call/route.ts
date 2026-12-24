import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { DEFAULT_CALLING, formatNumber, hasCallableNumber } from '@/lib/calling/calling'
import { sendCallRequest } from '@/lib/calling/integration'
import { decrypt } from '@/lib/whatsapp/encryption'

// An agent clicked "Call". The softphone link itself opens in the
// browser; this route (1) asks the phone-system integration to place
// the call when one is set up, and (2) logs a note on the contact so
// the team sees who called and when.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const METHODS = ['softphone', 'phone', 'copy', 'integration'] as const
type Method = (typeof METHODS)[number]

const METHOD_LABEL: Record<Method, string> = {
  softphone: 'softphone',
  phone: 'mobile phone',
  copy: 'number copied',
  integration: 'phone system',
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`call:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const contactId = body?.contact_id
    const conversationId = body?.conversation_id ?? null
    const method = body?.method as Method
    if (typeof contactId !== 'string' || !UUID.test(contactId)) {
      return NextResponse.json({ error: 'contact_id is required' }, { status: 400 })
    }
    if (conversationId !== null && (typeof conversationId !== 'string' || !UUID.test(conversationId))) {
      return NextResponse.json({ error: 'Bad conversation_id' }, { status: 400 })
    }
    if (!METHODS.includes(method)) return NextResponse.json({ error: 'Bad method' }, { status: 400 })

    const db = supabaseAdmin()
    const [{ data: contact }, { data: settings }, { data: me }] = await Promise.all([
      db.from('contacts').select('id, name, phone').eq('id', contactId).eq('account_id', accountId).maybeSingle(),
      db
        .from('account_calling')
        .select('enabled, number_format, dial_prefix, integration_enabled, integration_url, integration_secret, log_calls')
        .eq('account_id', accountId)
        .maybeSingle(),
      db.from('profiles').select('full_name, email, phone_extension').eq('user_id', userId).maybeSingle(),
    ])
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 })
    if (!hasCallableNumber(contact.phone)) {
      return NextResponse.json({ error: 'This contact has no phone number' }, { status: 400 })
    }
    const s = { ...DEFAULT_CALLING, ...(settings ?? {}) }
    if (!s.enabled) return NextResponse.json({ error: 'Calling is turned off for this workspace' }, { status: 403 })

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
        requested_at: new Date().toISOString(),
        number: formatNumber(contact.phone, s),
        contact: { id: contact.id, name: contact.name ?? null },
        agent: {
          id: userId,
          name: me?.full_name ?? null,
          email: me?.email ?? null,
          extension: me?.phone_extension ?? null,
        },
        conversation_id: conversationId as string | null,
      })
      integration = result.ok ? { ok: true } : { ok: false, error: result.error }
    }

    if (s.log_calls && method !== 'copy' && (integration === null || integration.ok)) {
      const who = me?.full_name || me?.email || 'An agent'
      await db.from('contact_notes').insert({
        contact_id: contact.id,
        account_id: accountId,
        user_id: userId,
        note_text: `📞 ${who} called ${formatNumber(contact.phone, s)} (${METHOD_LABEL[method]})`,
      })
    }

    if (integration && !integration.ok) {
      return NextResponse.json({ ok: false, error: integration.error }, { status: 502 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
