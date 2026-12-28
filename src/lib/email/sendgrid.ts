/**
 * SendGrid v3 Mail Send. Only fetch, no SDK.
 * https://www.twilio.com/docs/sendgrid/api-reference/mail-send/mail-send
 */

const API = 'https://api.sendgrid.com/v3'

export class SendGridError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
    this.name = 'SendGridError'
  }
}

export interface SendGridMail {
  apiKey: string
  from: { email: string; name?: string | null }
  to: { email: string; name?: string | null }
  replyTo?: string | null
  subject: string
  text: string
  html: string
  headers?: Record<string, string>
  /** Echoed back by SendGrid's event webhook; handy for support. */
  customArgs?: Record<string, string>
  fetchImpl?: typeof fetch
}

function errorText(status: number, body: unknown): string {
  const errors = (body as { errors?: { message?: string; field?: string }[] } | null)?.errors
  const first = errors?.find((e) => e.message)?.message
  if (status === 401) return 'SendGrid rejected the API key. Check it in Settings → Email.'
  if (status === 403) {
    return first?.toLowerCase().includes('verified sender') || first?.toLowerCase().includes('from address')
      ? 'The "from" address is not a verified sender in SendGrid. Verify it (Settings → Sender Authentication in SendGrid) and try again.'
      : `SendGrid refused the email: ${first ?? 'permission denied'} (the API key needs the "Mail Send" permission).`
  }
  if (status === 429) return 'SendGrid rate limit reached. Try again in a minute.'
  return `SendGrid error ${status}${first ? `: ${first}` : ''}`
}

/** Send one email. Returns SendGrid's message id (X-Message-Id), when given. */
export async function sendGridMail(m: SendGridMail): Promise<string | null> {
  const doFetch = m.fetchImpl ?? fetch
  const payload: Record<string, unknown> = {
    personalizations: [{ to: [{ email: m.to.email, ...(m.to.name ? { name: m.to.name.slice(0, 200) } : {}) }] }],
    from: { email: m.from.email, ...(m.from.name ? { name: m.from.name } : {}) },
    subject: m.subject,
    content: [
      { type: 'text/plain', value: m.text },
      { type: 'text/html', value: m.html },
    ],
  }
  if (m.replyTo) payload.reply_to = { email: m.replyTo }
  if (m.headers && Object.keys(m.headers).length) payload.headers = m.headers
  if (m.customArgs && Object.keys(m.customArgs).length) payload.custom_args = m.customArgs

  const res = await doFetch(`${API}/mail/send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${m.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status === 202 || res.ok) return res.headers.get('x-message-id')
  const body = await res.json().catch(() => null)
  throw new SendGridError(errorText(res.status, body), res.status)
}

/** Check a key works: it must be able to read its own scopes and include mail.send. */
export async function checkSendGridKey(apiKey: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetchImpl(`${API}/scopes`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (res.status === 401) return { ok: false, error: 'SendGrid rejected the API key.' }
    // A restricted key without scopes access still may send: don't block on 403.
    if (res.status === 403) return { ok: true }
    if (!res.ok) return { ok: false, error: `SendGrid answered ${res.status}. Try again.` }
    const body = (await res.json().catch(() => null)) as { scopes?: string[] } | null
    if (body?.scopes && !body.scopes.includes('mail.send')) {
      return { ok: false, error: 'This API key cannot send email. Give it the "Mail Send" permission in SendGrid.' }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Could not reach SendGrid. Try again.' }
  }
}
