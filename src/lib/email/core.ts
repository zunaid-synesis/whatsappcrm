/**
 * Email (Sprint 14): pure helpers, no database or network, easy to test.
 */

export const MAX_SUBJECT = 500
export const MAX_BODY = 50_000
export const MAX_SIGNATURE = 2000

export interface EmailRow {
  id: string
  contact_id: string | null
  lead_id: string | null
  user_id: string | null
  direction: 'out' | 'in'
  from_email: string
  from_name: string | null
  to_email: string
  subject: string
  body_text: string
  message_id: string | null
  status: 'sent' | 'failed' | 'received'
  error: string | null
  automated: boolean
  attachment_count: number
  read_at: string | null
  created_at: string
}

export const EMAIL_COLUMNS =
  'id, contact_id, lead_id, user_id, direction, from_email, from_name, to_email, subject, body_text, message_id, status, error, automated, attachment_count, read_at, created_at'

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/

export function isEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 320 && EMAIL_RE.test(value.trim())
}

/** "Jane Doe <jane@x.com>" / "jane@x.com" → { email, name }. The first address only. */
export function parseAddress(raw: string | null | undefined): { email: string; name: string | null } | null {
  if (!raw) return null
  const first = splitAddresses(raw)[0]
  if (!first) return null
  const angle = /^(.*)<([^>]+)>\s*$/.exec(first)
  if (angle) {
    const email = angle[2].trim().toLowerCase()
    const name = angle[1].trim().replace(/^"(.*)"$/, '$1').trim()
    return isEmail(email) ? { email, name: name || null } : null
  }
  const email = first.trim().toLowerCase()
  return isEmail(email) ? { email, name: null } : null
}

/** Split an address list on commas outside quotes. */
export function splitAddresses(raw: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  let angle = false
  for (const ch of raw) {
    if (ch === '"') quoted = !quoted
    if (ch === '<') angle = true
    if (ch === '>') angle = false
    if (ch === ',' && !quoted && !angle) {
      if (cur.trim()) out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

/** All addresses in a list (To, Cc), lowercased. */
export function addressList(raw: string | null | undefined): string[] {
  if (!raw) return []
  return splitAddresses(raw)
    .map((a) => parseAddress(a)?.email)
    .filter((e): e is string => !!e)
}

export function replySubject(subject: string | null | undefined): string {
  const s = (subject ?? '').trim()
  if (!s) return ''
  return /^(re|aw|sv|antw|res)\s*:/i.test(s) ? s : `Re: ${s}`
}

/** The same thread: subjects equal once "Re:"/"Fwd:" prefixes are gone. */
export function baseSubject(subject: string | null | undefined): string {
  let s = (subject ?? '').trim()
  for (;;) {
    const next = s.replace(/^(re|aw|sv|antw|res|fwd?|tr)\s*:\s*/i, '')
    if (next === s) return s.toLowerCase()
    s = next
  }
}

/**
 * The new part of a reply: everything above the quoted earlier message
 * ("On … wrote:", "-----Original Message-----", a "From:" header block,
 * or a run of ">" lines at the end). Falls back to the whole text.
 */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  let cut = lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const next = (lines[i + 1] ?? '').trim()
    if (/^-{2,}\s*original message\s*-{2,}$/i.test(line)) {
      cut = i
      break
    }
    // "On Mon, 1 Jan 2026 at 10:00, Jane <jane@x.com> wrote:" (may wrap onto two lines).
    if (/^on\b.+wrote:$/i.test(line) || (/^on\b/i.test(line) && /wrote:$/i.test(next) && line.length + next.length < 300)) {
      cut = i
      break
    }
    if (/^from:\s.+/i.test(line) && i > 0 && lines.slice(i + 1, i + 5).some((l) => /^(sent|date|to|subject):\s/i.test(l.trim()))) {
      cut = i
      break
    }
  }
  let body = lines.slice(0, cut)
  // Trailing ">" quote block.
  let end = body.length
  while (end > 0 && (body[end - 1].trim() === '' || body[end - 1].trimStart().startsWith('>'))) end--
  if (end > 0 && end < body.length && body.slice(end).some((l) => l.trimStart().startsWith('>'))) body = body.slice(0, end)
  const out = body.join('\n').trim()
  return out || text.trim()
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Plain text → simple HTML (escaped, line breaks, links). */
export function textToHtml(text: string): string {
  const linked = escapeHtml(text).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (url) => `<a href="${url}">${url}</a>`)
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${linked.replace(/\n/g, '<br>')}</div>`
}

/** HTML → readable plain text, for an email that came without a text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** One header's value from a raw header block (unfolds continuation lines). */
export function headerValue(headers: string | null | undefined, name: string): string | null {
  if (!headers) return null
  const unfolded = headers.replace(/\r\n/g, '\n').replace(/\n[ \t]+/g, ' ')
  const re = new RegExp(`^${name.replace(/[-]/g, '\\-')}:\\s*(.*)$`, 'im')
  const m = re.exec(unfolded)
  return m ? m[1].trim() || null : null
}

/** The first <…> id in a Message-ID / In-Reply-To / References value. */
export function messageIds(value: string | null | undefined): string[] {
  if (!value) return []
  return [...value.matchAll(/<[^<>\s]+>/g)].map((m) => m[0])
}

export function makeMessageId(fromEmail: string, random: string): string {
  const domain = fromEmail.split('@')[1] || 'wacrm.local'
  return `<${random}@${domain}>`
}

export interface PlaceholderValues {
  name?: string | null
  email?: string | null
  phone?: string | null
  company?: string | null
  vars?: Record<string, string | undefined>
}

/**
 * {{contact.name}}, {{contact.first_name}}, {{contact.email}}, {{contact.phone}}, {{contact.company}}, {{vars.x}}.
 * A fallback after a bar is used when the value is empty: {{contact.first_name|there}}.
 */
export function fillPlaceholders(template: string, v: PlaceholderValues): string {
  return template.replace(/\{\{\s*([\w.]+)\s*(?:\|([^}]{0,100}))?\}\}/g, (_, key: string, fallback?: string) => {
    const value = placeholderValue(key, v)
    return value.trim() ? value : (fallback ?? '').trim()
  })
}

/** The same placeholders inside HTML: each value is escaped. */
export function fillPlaceholdersHtml(html: string, v: PlaceholderValues): string {
  return html.replace(/\{\{\s*([\w.]+)\s*(?:\|([^}]{0,100}))?\}\}/g, (_, key: string, fallback?: string) => {
    const value = placeholderValue(key, v)
    return value.trim() ? escapeHtml(value) : (fallback ?? '').trim()
  })
}

function placeholderValue(key: string, v: PlaceholderValues): string {
  {
    const [ns, prop] = key.split('.')
    if (ns === 'contact') {
      if (prop === 'name') return v.name ?? ''
      if (prop === 'first_name') return (v.name ?? '').trim().split(/\s+/)[0] ?? ''
      if (prop === 'email') return v.email ?? ''
      if (prop === 'phone') return v.phone ?? ''
      if (prop === 'company') return v.company ?? ''
    }
    if (ns === 'vars' && prop) return v.vars?.[prop] ?? ''
    return ''
  }
}

export function withSignature(body: string, signature: string | null | undefined): string {
  const sig = (signature ?? '').trim()
  return sig ? `${body.trimEnd()}\n\n--\n${sig}` : body
}

// ------------------------------------------------------------------ input

export interface EmailSettingsInput {
  api_key?: string
  from_email: string
  from_name: string | null
  reply_to: string | null
  signature: string | null
}

function optText(v: unknown, max: number): string | null | { error: true } {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string') return { error: true }
  const s = v.trim()
  if (s.length > max) return { error: true }
  return s || null
}

/** Settings form → saved values. The API key may be left out to keep the saved one. */
export function cleanEmailSettings(body: Record<string, unknown> | null, hasKey: boolean): { settings: EmailSettingsInput } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const settings: EmailSettingsInput = { from_email: '', from_name: null, reply_to: null, signature: null }
  if (typeof body.api_key === 'string' && body.api_key.trim()) {
    const key = body.api_key.trim()
    if (!/^SG\.[\w-]{10,}\.[\w-]{10,}$/.test(key)) return { error: 'That does not look like a SendGrid API key (it starts with "SG.").' }
    settings.api_key = key
  } else if (!hasKey) {
    return { error: 'Paste your SendGrid API key.' }
  }
  if (!isEmail(body.from_email)) return { error: 'Enter the address emails are sent from.' }
  settings.from_email = (body.from_email as string).trim().toLowerCase()
  const name = optText(body.from_name, 120)
  if (name && typeof name === 'object') return { error: 'The sender name is too long.' }
  settings.from_name = name as string | null
  if (body.reply_to !== undefined && body.reply_to !== null && body.reply_to !== '') {
    if (!isEmail(body.reply_to)) return { error: 'The reply-to address is not a valid email.' }
    settings.reply_to = (body.reply_to as string).trim().toLowerCase()
  }
  const sig = optText(body.signature, MAX_SIGNATURE)
  if (sig && typeof sig === 'object') return { error: 'The signature is too long.' }
  settings.signature = sig as string | null
  return { settings }
}

export interface SendInput {
  contact_id: string
  lead_id: string | null
  subject: string
  text: string
  reply_to_id: string | null
  /** CC15: designed HTML from a template (sanitised when sent). */
  html: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function cleanSendInput(body: Record<string, unknown> | null): { input: SendInput } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  if (typeof body.contact_id !== 'string' || !UUID.test(body.contact_id)) return { error: 'Pick a contact.' }
  const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
  if (!subject) return { error: 'Add a subject.' }
  if (subject.length > MAX_SUBJECT) return { error: 'The subject is too long.' }
  const html = typeof body.html === 'string' && body.html.trim() ? body.html : null
  if (html && html.length > 500_000) return { error: 'The email is too long.' }
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text && !html) return { error: 'Write a message.' }
  if (text.length > MAX_BODY) return { error: 'The message is too long.' }
  const lead = typeof body.lead_id === 'string' && UUID.test(body.lead_id) ? body.lead_id : null
  const replyTo = typeof body.reply_to_id === 'string' && UUID.test(body.reply_to_id) ? body.reply_to_id : null
  return { input: { contact_id: body.contact_id, lead_id: lead, subject, text, html, reply_to_id: replyTo } }
}

/** "SG.abc…wxyz": enough of a saved key to recognise it. */
export function maskKey(key: string): string {
  return key.length > 8 ? `${key.slice(0, 5)}…${key.slice(-4)}` : '…'
}
