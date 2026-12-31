import { buildSignatureHeader } from '@/lib/webhooks/sign'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { pinnedFetch } from '@/lib/webhooks/pinned-fetch'

/**
 * Server-side click-to-call: POST a signed JSON request to the
 * workspace's PBX / CTI URL so it places the call (rings the agent's
 * extension, then dials the customer). Same signing scheme as the
 * outgoing webhooks: header `X-Wacrm-Signature: t=<unix>,v1=<hex>` where
 * v1 = HMAC-SHA256(secret, "<t>.<raw body>").
 */

export interface CallRequestPayload {
  event: 'call.requested'
  /** Send this back as crm_call_id in call events. */
  crm_call_id?: string
  requested_at: string
  number: string
  /** id is null for someone from Accounts created who has no contact yet. */
  contact: { id: string | null; name: string | null }
  /** Set when the call is to a person from Accounts created. */
  app_user_id?: string | null
  agent: {
    id: string
    name: string | null
    email: string | null
    extension: string | null
    /** The agent's own softphone connection, when set up (Settings → Calling). */
    connection?: { provider: string | null; user_id: string | null; api_key: string | null; api_secret: string | null } | null
  }
  conversation_id: string | null
}

export type IntegrationResult = { ok: true; status: number } | { ok: false; error: string }

const TIMEOUT_MS = 8000

/** Only https to a public address. */
export async function isAllowedIntegrationUrl(url: string): Promise<boolean> {
  try {
    if (new URL(url).protocol !== 'https:') return false
  } catch {
    return false
  }
  return isDeliverableUrl(url)
}

export async function sendCallRequest(
  url: string,
  secret: string,
  payload: CallRequestPayload,
  now: () => number = Date.now,
): Promise<IntegrationResult> {
  if (!(await isAllowedIntegrationUrl(url))) {
    return { ok: false, error: 'The integration URL must be a public https address' }
  }
  const body = JSON.stringify(payload)
  try {
    const res = await pinnedFetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wacrm-Event': 'call.requested',
        'X-Wacrm-Signature': buildSignatureHeader(body, secret, Math.floor(now() / 1000)),
      },
      body,
      // A redirect could bounce to an internal address; refuse it.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (res.ok) return { ok: true, status: res.status }
    // Show the agent the PBX's reason, briefly.
    const text = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 200)
    return { ok: false, error: `Phone system answered ${res.status}${text ? `: ${text}` : ''}` }
  } catch (err) {
    const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
    return { ok: false, error: timeout ? 'The phone system did not answer in time' : 'Could not reach the phone system' }
  }
}
