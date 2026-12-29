import { after, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifySignatureHeader } from '@/lib/webhooks/sign'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { cleanPhoneEvent } from '@/lib/phone-connections/core'
import { applyPhoneEvent, ConnectionError } from '@/lib/phone-connections/server'
import { storeRecording } from '@/lib/calls/recordings'

// Room to copy a recording after answering.
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Call events from the phone system: POST /api/phone/events?account=<workspace id>
 * Signed like the CRM's own requests, with the workspace's integration
 * secret (Settings → Calling): X-Wacrm-Signature: t=<unix>,v1=<HMAC-SHA256 of "<t>.<raw body>">.
 * Body: { event, call_id, agent, crm_call_id?, direction?, number?, started_at?,
 * answered_at?, ended_at?, duration_seconds?, recording_url? }. See docs/softphone.md.
 */
export async function POST(request: Request) {
  const account = new URL(request.url).searchParams.get('account') ?? ''
  if (!UUID.test(account)) return NextResponse.json({ error: 'account is required' }, { status: 400 })
  const limit = checkRateLimit(`phone-events:${account}`, { limit: 600, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const raw = await request.text()
  if (raw.length > 64_000) return NextResponse.json({ error: 'Body too large' }, { status: 413 })
  const db = supabaseAdmin()
  const { data: settings } = await db.from('account_calling').select('integration_enabled, integration_secret').eq('account_id', account).maybeSingle()
  let secret: string | null = null
  try {
    secret = settings?.integration_enabled && settings.integration_secret ? decrypt(settings.integration_secret) : null
  } catch {
    secret = null
  }
  const header = request.headers.get('x-wacrm-signature') ?? ''
  // Same answer for an unknown workspace and a bad signature.
  if (!secret || !header || !verifySignatureHeader(header, raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const clean = cleanPhoneEvent(body)
  if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
  try {
    const result = await applyPhoneEvent(db, account, clean.event)
    // CC7: keep our own copy of the recording (after answering the phone system).
    const recording = clean.event.recording_url
    if (recording) after(() => storeRecording(db, account, result.call_id, recording).then(() => undefined))
    return NextResponse.json({ ok: true, ...result })
  } catch (err) {
    if (err instanceof ConnectionError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error('[phone] event failed', err)
    return NextResponse.json({ error: 'Could not save the event' }, { status: 500 })
  }
}
