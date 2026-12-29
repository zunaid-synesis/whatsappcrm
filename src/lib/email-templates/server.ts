/** CC15 email templates on the server: load, save, the HTML to send, test sends and images. */

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadEmailConfig, EmailError } from '@/lib/email/server'
import { fillPlaceholdersHtml, fillPlaceholders } from '@/lib/email/core'
import { sendGridMail, SendGridError } from '@/lib/email/sendgrid'
import { emailHtmlToText, normalizeDesign, renderDesign, type Design, type TemplateInput } from './core'
import { sanitizeEmailHtml } from './sanitize'

export const TEMPLATE_LIST_COLUMNS = 'id, name, subject, mode, created_by, updated_by, created_at, updated_at'
export const TEMPLATE_COLUMNS = `${TEMPLATE_LIST_COLUMNS}, design, html, text`

export interface TemplateRow {
  id: string
  name: string
  subject: string
  mode: 'design' | 'html'
  design: Design
  html: string
  text: string
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

/** The HTML a template sends (design mode renders fresh; empty image boxes left out). Not yet sanitised or filled. */
export function templateSendHtml(t: Pick<TemplateRow, 'mode' | 'design' | 'html'>): string {
  return t.mode === 'html' ? t.html : renderDesign(normalizeDesign(t.design), '', { send: true })
}

/** Columns to store for a saved template. */
export function templateRow(input: TemplateInput): Pick<TemplateRow, 'name' | 'subject' | 'mode' | 'design' | 'html' | 'text'> {
  const html = input.mode === 'html' ? input.html : renderDesign(input.design)
  const sendable = input.mode === 'html' ? input.html : renderDesign(input.design, '', { send: true })
  return { name: input.name, subject: input.subject, mode: input.mode, design: input.design, html, text: emailHtmlToText(sanitizeEmailHtml(sendable)).slice(0, 100_000) }
}

export async function loadTemplate(db: SupabaseClient, accountId: string, id: string): Promise<TemplateRow | null> {
  const { data } = await db.from('email_templates').select(TEMPLATE_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as TemplateRow | null) ?? null
}

/** Send a template to the person editing it, filled with their own name. Not saved as an email. */
export async function sendTestEmail(db: SupabaseClient, a: { accountId: string; to: string; name: string | null; subject: string; html: string }): Promise<void> {
  const config = await loadEmailConfig(db, a.accountId)
  if (!config) throw new EmailError('Email is not set up. Add your SendGrid key in Settings → Email.', 400, 'not_configured')
  const values = { name: a.name, email: a.to, phone: null, company: null }
  const html = sanitizeEmailHtml(fillPlaceholdersHtml(a.html, values))
  const subject = `[Test] ${fillPlaceholders(a.subject || '(no subject)', values)}`.slice(0, 500)
  try {
    await sendGridMail({
      apiKey: config.api_key,
      from: { email: config.from_email, name: config.from_name },
      to: { email: a.to, name: a.name },
      replyTo: config.reply_to,
      subject,
      text: emailHtmlToText(html) || ' ',
      html,
      customArgs: { account: a.accountId, test: '1' },
    })
  } catch (err) {
    throw new EmailError(err instanceof SendGridError ? err.message : 'Could not reach SendGrid. Try again.', 400, 'send_failed')
  }
}

const IMAGE_TYPES: Record<string, { ext: string; magic: (b: Uint8Array) => boolean }> = {
  'image/png': { ext: 'png', magic: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  'image/jpeg': { ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/gif': { ext: 'gif', magic: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 },
  'image/webp': { ext: 'webp', magic: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 },
}
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024

/** Store an email image (PNG, JPEG, GIF or WebP up to 4 MB) and return its public https address. */
export async function uploadEmailImage(db: SupabaseClient, accountId: string, file: File): Promise<string> {
  const kind = IMAGE_TYPES[file.type]
  if (!kind) throw new EmailError('Use a PNG, JPEG, GIF or WebP image.', 400, 'bad_type')
  if (file.size > MAX_IMAGE_BYTES) throw new EmailError('Images can be up to 4 MB.', 400, 'too_big')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!kind.magic(bytes)) throw new EmailError('That file is not a real image.', 400, 'bad_type')
  const path = `${accountId}/${randomUUID()}.${kind.ext}`
  const { error } = await db.storage.from('email-images').upload(path, bytes, { contentType: file.type, cacheControl: '31536000', upsert: false })
  if (error) throw new EmailError('Could not store the image. Try again.', 502, 'upload_failed')
  return db.storage.from('email-images').getPublicUrl(path).data.publicUrl
}
