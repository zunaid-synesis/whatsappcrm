import { NextResponse, after } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { verifyMetaWebhookSignature, verifyTokenMatches } from '@/lib/whatsapp/webhook-signature'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'
import { parseMessengerEvents, parseMessengerReceipts } from '@/lib/messenger/events'
import { processMessengerEvent } from '@/lib/messenger/inbound'
import { applyMessengerReceipt } from '@/lib/messenger/receipts'
import { parseLeadgenChanges } from '@/lib/leads/sources/core'
import { handleLeadgen } from '@/lib/leads/sources/run'

// Facebook Messenger webhook. Meta signs it with the same App Secret as
// the WhatsApp webhook (META_APP_SECRET), so the same verifier applies.
export const maxDuration = 60

// GET — Meta's subscription handshake. The verify token is the one shown
// on Settings → Messenger for the connected Page.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const mode = searchParams.get('hub.mode')
  const challenge = searchParams.get('hub.challenge')
  const verifyToken = searchParams.get('hub.verify_token')
  if (mode !== 'subscribe' || !challenge || !verifyToken) {
    return NextResponse.json({ error: 'Missing verification parameters' }, { status: 400 })
  }

  const { data: configs, error } = await supabaseAdmin()
    .from('messenger_config')
    .select('verify_token')
  if (error || !configs) {
    return NextResponse.json({ error: 'Verification failed' }, { status: 403 })
  }
  const matched = configs.some((c: { verify_token: string | null }) => {
    if (!c.verify_token) return false
    try {
      return verifyTokenMatches(decrypt(c.verify_token), verifyToken)
    } catch {
      return false
    }
  })
  if (!matched) {
    return NextResponse.json({ error: 'Verification token mismatch' }, { status: 403 })
  }
  return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } })
}

// POST — incoming messages. Acknowledge fast, process in after().
export async function POST(request: Request) {
  const rawBody = await readCappedBody(request)
  if (rawBody === null) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 })
  }
  const signer = verifyMetaWebhookSignature(rawBody, request.headers.get('x-hub-signature-256'))
  if (!signer) {
    console.warn('[messenger webhook] rejected request with invalid signature')
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const events = parseMessengerEvents(body)
  const receipts = parseMessengerReceipts(body)
  // Facebook Lead Ads: the Page webhook also carries new form leads.
  const leadgen = parseLeadgenChanges(body)
  if (events.length > 0 || receipts.length > 0 || leadgen.length > 0) {
    after(async () => {
      const db = supabaseAdmin()
      // Sequential so two messages from one person keep their order.
      for (const event of events) {
        await processMessengerEvent(db, event)
      }
      // Delivered / read ticks on messages we sent.
      for (const receipt of receipts) {
        await applyMessengerReceipt(db, receipt)
      }
      for (const change of leadgen) {
        await handleLeadgen(db, change)
      }
    })
  }
  return NextResponse.json({ status: 'received' }, { status: 200 })
}
