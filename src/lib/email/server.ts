import { unsubscribeFooter } from '@/lib/bulk-email/core'
import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { resolveAuditUserId } from '@/lib/api/v1/contacts'
import { leadForContact } from '@/lib/calls/server'
import { leadFromNewChat } from '@/lib/leads/from-chat'
import { notifyUserPush } from '@/lib/push/send'
import { hasMinRole, type AccountRole } from '@/lib/auth/roles'
import {
  EMAIL_COLUMNS,
  MAX_BODY,
  addressList,
  fillPlaceholders,
  fillPlaceholdersHtml,
  headerValue,
  htmlToText,
  isEmail,
  messageIds,
  parseAddress,
  stripQuoted,
  textToHtml,
  withSignature,
  type EmailRow,
} from './core'
import { SendGridError, sendGridMail } from './sendgrid'
import { checkRecord } from '@/lib/duplicates/server'
import { sanitizeEmailHtml } from '@/lib/email-templates/sanitize'
import { addHtmlFooter, emailHtmlToText, unsubscribeHtml } from '@/lib/email-templates/core'

export class EmailError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
  ) {
    super(message)
    this.name = 'EmailError'
  }
}

export interface EmailConfig {
  account_id: string
  api_key: string
  from_email: string
  from_name: string | null
  reply_to: string | null
  signature: string | null
  inbound_token: string
  last_inbound_at: string | null
  created_by: string | null
}

const CONFIG_COLUMNS = 'account_id, api_key, from_email, from_name, reply_to, signature, inbound_token, last_inbound_at, created_by'

export function newInboundToken(): string {
  return randomBytes(24).toString('base64url')
}

/** The account's email settings with the API key decrypted, or null. */
export async function loadEmailConfig(db: SupabaseClient, accountId: string): Promise<EmailConfig | null> {
  const { data } = await db.from('email_config').select(CONFIG_COLUMNS).eq('account_id', accountId).maybeSingle()
  if (!data) return null
  try {
    return { ...(data as EmailConfig), api_key: decrypt(data.api_key as string) }
  } catch {
    return null
  }
}

interface ContactRow {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  company: string | null
}

async function loadContact(db: SupabaseClient, accountId: string, contactId: string): Promise<ContactRow | null> {
  const { data } = await db.from('contacts').select('id, name, email, phone, company').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  return (data as ContactRow | null) ?? null
}

export interface SendEmailArgs {
  accountId: string
  /** Who sent it; null for automations. */
  userId: string | null
  /** The contact to email. Leave null to email an app user (or any address) straight: give `to`. */
  contactId: string | null
  leadId?: string | null
  appUserId?: string | null
  /** Address and name when there is no contact. */
  to?: string | null
  toName?: string | null
  subject: string
  text: string
  /** CC15: designed HTML (a template). Sanitised and filled here; the text version is made from it. */
  html?: string | null
  /** The email this answers (threads the reply in the customer's mail app). */
  replyToId?: string | null
  automated?: boolean
  /** Fill {{contact.*}} / {{vars.*}} placeholders. */
  vars?: Record<string, string | undefined>
  /** CC12: part of a bulk send. Not threaded under past emails; carries an unsubscribe link. */
  campaignId?: string | null
  unsubscribeUrl?: string | null
  fetchImpl?: typeof fetch
}

/**
 * Send an email to a contact through the account's SendGrid key and keep
 * a copy. A SendGrid failure is saved as a failed email and thrown.
 */
export async function sendEmail(db: SupabaseClient, a: SendEmailArgs): Promise<EmailRow> {
  const config = await loadEmailConfig(db, a.accountId)
  if (!config) throw new EmailError('Email is not set up. Add your SendGrid key in Settings → Email.', 400, 'not_configured')
  let contact: ContactRow | null
  if (a.contactId) {
    contact = await loadContact(db, a.accountId, a.contactId)
    if (!contact) throw new EmailError('Contact not found.', 404, 'no_contact')
  } else {
    // An app user who isn't a contact: their own name, address and phone fill the placeholders.
    let phone: string | null = null
    let name = a.toName ?? null
    if (a.appUserId) {
      const { data: u } = await db.from('app_users').select('name, phone').eq('id', a.appUserId).eq('account_id', a.accountId).maybeSingle()
      phone = (u?.phone as string | null) ?? null
      name = name ?? (u?.name as string | null) ?? null
    }
    contact = { id: '', name, email: a.to ?? null, phone, company: null }
  }
  let to = (contact.email ?? '').trim().toLowerCase()
  // The lead may have the address when the contact doesn't: copy it over.
  if (!isEmail(to) && a.leadId) {
    const { data: lead } = await db.from('leads').select('email').eq('id', a.leadId).eq('account_id', a.accountId).maybeSingle()
    const leadEmail = ((lead?.email as string | null) ?? '').trim().toLowerCase()
    if (isEmail(leadEmail)) {
      to = leadEmail
      if (a.contactId) await db.from('contacts').update({ email: leadEmail }).eq('id', contact.id).eq('account_id', a.accountId)
    }
  }
  if (!isEmail(to)) throw new EmailError('This contact has no email address.', 400, 'no_email')

  const values = { name: contact.name, email: contact.email, phone: contact.phone, company: contact.company, vars: a.vars }
  const subject = fillPlaceholders(a.subject, values).trim().slice(0, 500)
  let html: string
  let text: string
  if (a.html?.trim()) {
    // A designed email: values escaped, then cleaned; its own footer replaces the signature.
    let designed = sanitizeEmailHtml(fillPlaceholdersHtml(a.html, values))
    if (a.unsubscribeUrl) designed = addHtmlFooter(designed, unsubscribeHtml(a.unsubscribeUrl))
    html = designed.slice(0, 500_000)
    const plain = emailHtmlToText(html).slice(0, MAX_BODY)
    if (!subject || !plain.trim()) throw new EmailError('Add a subject and a message.', 400, 'empty')
    text = plain
  } else {
    const body = fillPlaceholders(a.text, values).trim().slice(0, MAX_BODY)
    if (!subject || !body) throw new EmailError('Add a subject and a message.', 400, 'empty')
    text = withSignature(body, config.signature) + (a.unsubscribeUrl ? unsubscribeFooter(a.unsubscribeUrl) : '')
    html = textToHtml(text)
  }

  // Thread under the email being answered (or the customer's latest one).
  const headers: Record<string, string> = {}
  let parentId = a.replyToId ?? null
  if (a.unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${a.unsubscribeUrl}>`
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
  }
  if (!parentId && !a.campaignId && a.contactId) {
    const { data: last } = await db
      .from('emails')
      .select('id')
      .eq('account_id', a.accountId)
      .eq('contact_id', a.contactId)
      .eq('direction', 'in')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    parentId = (last?.id as string | undefined) ?? null
  }
  let inReplyTo: string | null = null
  if (parentId) {
    const { data: parent } = await db.from('emails').select('message_id').eq('id', parentId).eq('account_id', a.accountId).maybeSingle()
    inReplyTo = (parent?.message_id as string | null) ?? null
    if (inReplyTo) {
      headers['In-Reply-To'] = inReplyTo
      headers['References'] = inReplyTo
    }
  }

  const leadId = a.leadId ?? (a.contactId ? await leadForContact(db, a.accountId, a.contactId) : null)
  const base = {
    account_id: a.accountId,
    contact_id: a.contactId,
    lead_id: leadId,
    ...(a.appUserId ? { app_user_id: a.appUserId } : {}),
    user_id: a.userId,
    direction: 'out' as const,
    from_email: config.from_email,
    from_name: config.from_name,
    to_email: to,
    subject,
    body_text: text,
    ...(a.html?.trim() ? { body_html: html } : {}),
    in_reply_to: inReplyTo,
    automated: !!a.automated,
    ...(a.campaignId ? { campaign_id: a.campaignId } : {}),
  }

  let providerId: string | null = null
  try {
    providerId = await sendGridMail({
      apiKey: config.api_key,
      from: { email: config.from_email, name: config.from_name },
      to: { email: to, name: contact.name },
      replyTo: config.reply_to,
      subject,
      text,
      html,
      headers,
      customArgs: { account: a.accountId },
      fetchImpl: a.fetchImpl,
    })
  } catch (err) {
    const message = err instanceof SendGridError ? err.message : 'Could not reach SendGrid. Try again.'
    await db.from('emails').insert({ ...base, status: 'failed', error: message.slice(0, 500) })
    throw new EmailError(message, err instanceof SendGridError && err.status < 500 ? 400 : 502, 'send_failed')
  }

  const { data: saved, error } = await db
    .from('emails')
    .insert({ ...base, status: 'sent', provider_id: providerId?.slice(0, 200) ?? null })
    .select(EMAIL_COLUMNS)
    .single()
  if (error) throw error
  if (leadId) await db.from('leads').update({ last_activity_at: new Date().toISOString() }).eq('id', leadId)
  return saved as EmailRow
}

// ------------------------------------------------------------------ inbound

/** The fields SendGrid Inbound Parse posts (default, not "raw"). */
export interface InboundFields {
  from?: string
  to?: string
  cc?: string
  subject?: string
  text?: string
  html?: string
  headers?: string
  attachments?: string
  envelope?: string
}

export type InboundResult =
  | { status: 'saved'; emailId: string; contactId: string; leadId: string | null; newContact: boolean }
  | { status: 'ignored'; reason: string }

async function findContactByEmail(db: SupabaseClient, accountId: string, email: string): Promise<ContactRow | null> {
  const { data } = await db
    .from('contacts')
    .select('id, name, email, phone, company')
    .eq('account_id', accountId)
    .ilike('email', email.replace(/[\\%_]/g, (c) => `\\${c}`))
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as ContactRow | null) ?? null
}

/** Save an email SendGrid received for the account with this inbound token. */
export async function receiveInbound(db: SupabaseClient, token: string, f: InboundFields): Promise<InboundResult | null> {
  const { data: cfg } = await db.from('email_config').select(CONFIG_COLUMNS).eq('inbound_token', token).maybeSingle()
  if (!cfg) return null
  const config = cfg as EmailConfig
  const accountId = config.account_id

  const from = parseAddress(f.from)
  if (!from) return { status: 'ignored', reason: 'no sender' }
  if (from.email === config.from_email) return { status: 'ignored', reason: 'from ourselves' }

  const messageId = messageIds(headerValue(f.headers, 'Message-ID'))[0] ?? null
  if (messageId) {
    const { data: dup } = await db.from('emails').select('id').eq('account_id', accountId).eq('message_id', messageId).limit(1)
    if (dup?.length) return { status: 'ignored', reason: 'duplicate' }
  }
  // Auto-replies (out-of-office, bounces) don't start leads or alerts.
  const autoSubmitted = (headerValue(f.headers, 'Auto-Submitted') ?? 'no').toLowerCase() !== 'no'

  let contact = await findContactByEmail(db, accountId, from.email)
  let newContact = false
  if (!contact) {
    const userId = config.created_by ?? (await resolveAuditUserId(db, accountId))
    const { data: created, error } = await db
      .from('contacts')
      .insert({ account_id: accountId, user_id: userId, phone: '', name: from.name || from.email, email: from.email })
      .select('id, name, email, phone, company')
      .single()
    if (error) throw error
    contact = created as ContactRow
    newContact = true
    await checkRecord(db, accountId, 'contact', contact.id)
  }

  const rawText = f.text?.trim() ? f.text : f.html ? htmlToText(f.html) : ''
  const toAddress = addressList(f.to)[0] ?? config.reply_to ?? config.from_email
  let leadId = await leadForContact(db, accountId, contact.id)
  if (!leadId && !autoSubmitted) {
    leadId = await leadFromNewChat(db, {
      accountId,
      contactId: contact.id,
      conversationId: null,
      channel: 'email',
      actingUserId: config.created_by ?? (await resolveAuditUserId(db, accountId)),
    })
  }

  const { data: saved, error } = await db
    .from('emails')
    .insert({
      account_id: accountId,
      contact_id: contact.id,
      lead_id: leadId,
      direction: 'in',
      from_email: from.email,
      from_name: from.name?.slice(0, 200) ?? null,
      to_email: toAddress.slice(0, 320),
      subject: (f.subject ?? '').trim().slice(0, 500),
      body_text: stripQuoted(rawText).slice(0, 100_000),
      body_html: f.html ? f.html.slice(0, 500_000) : null,
      message_id: messageId?.slice(0, 500) ?? null,
      in_reply_to: messageIds(headerValue(f.headers, 'In-Reply-To'))[0]?.slice(0, 500) ?? null,
      status: 'received',
      attachment_count: Math.max(0, Math.min(1000, Number.parseInt(f.attachments ?? '0', 10) || 0)),
    })
    .select('id')
    .single()
  if (error) throw error

  const now = new Date().toISOString()
  await db.from('email_config').update({ last_inbound_at: now }).eq('account_id', accountId)
  if (leadId) await db.from('leads').update({ last_activity_at: now }).eq('id', leadId)
  if (!autoSubmitted) await alertInbound(db, accountId, leadId, contact, f.subject ?? '')

  return { status: 'saved', emailId: saved.id as string, contactId: contact.id, leadId, newContact }
}

/** Push + notification: the lead's owner, or every agent when nobody owns it. */
async function alertInbound(db: SupabaseClient, accountId: string, leadId: string | null, contact: ContactRow, subject: string): Promise<void> {
  try {
    let userIds: string[] = []
    if (leadId) {
      const { data: lead } = await db.from('leads').select('owner_id').eq('id', leadId).maybeSingle()
      if (lead?.owner_id) userIds = [lead.owner_id as string]
    }
    if (!userIds.length) {
      const { data } = await db.from('profiles').select('user_id, account_role').eq('account_id', accountId)
      userIds = (data ?? [])
        .filter((p) => p.user_id && hasMinRole((p.account_role as AccountRole) ?? 'viewer', 'agent'))
        .map((p) => p.user_id as string)
    }
    const who = contact.name || contact.email || 'Someone'
    const title = `Email from ${who}`.slice(0, 200)
    const body = (subject || '(no subject)').slice(0, 300)
    await Promise.all(
      userIds.map((userId) =>
        notifyUserPush({ db, userId, kind: 'lead', payload: { title, body, url: `/email?c=${contact.id}`, tag: `email-${contact.id}` } }),
      ),
    )
  } catch (err) {
    console.warn('[email] alert failed:', (err as Error).message)
  }
}
