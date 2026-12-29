/** CC12 bulk email: pure rules (recipients, input, unsubscribe footer). */

import { isEmail, MAX_BODY } from '@/lib/email/core'

export const MAX_RECIPIENTS = 5000
/** Sent per cron run per campaign (SendGrid calls are one by one). */
export const BATCH = 40

export type SkipReason = 'no_email' | 'no_contact' | 'duplicate' | 'suppressed' | 'cancelled'

export interface Candidate {
  lead_id: string | null
  contact_id: string | null
  name: string | null
  email: string | null
}

export interface PlannedRecipient extends Candidate {
  email: string
  status: 'queued' | 'skipped'
  skip_reason: SkipReason | null
}

/** Who gets the email: one per address, never a suppressed one; everyone else is listed with why not. */
export function planRecipients(candidates: Candidate[], suppressed: Set<string>): PlannedRecipient[] {
  const seen = new Set<string>()
  return candidates.map((c) => {
    const email = (c.email ?? '').trim().toLowerCase()
    let reason: SkipReason | null = null
    if (!isEmail(email)) reason = 'no_email'
    else if (!c.contact_id) reason = 'no_contact'
    else if (suppressed.has(email)) reason = 'suppressed'
    else if (seen.has(email)) reason = 'duplicate'
    if (!reason) seen.add(email)
    return { ...c, email: email.slice(0, 320), status: reason ? 'skipped' : 'queued', skip_reason: reason }
  })
}

export function summarize(rows: PlannedRecipient[]): { total: number; sending: number; skipped: Record<SkipReason, number> } {
  const skipped: Record<SkipReason, number> = { no_email: 0, no_contact: 0, duplicate: 0, suppressed: 0, cancelled: 0 }
  for (const r of rows) if (r.skip_reason) skipped[r.skip_reason] += 1
  return { total: rows.length, sending: rows.filter((r) => r.status === 'queued').length, skipped }
}

export function cleanCampaignInput(body: Record<string, unknown> | null): { subject: string; body: string } | { error: string } {
  const subject = typeof body?.subject === 'string' ? body.subject.trim() : ''
  const text = typeof body?.body === 'string' ? body.body.replace(/\r/g, '').trim() : ''
  if (!subject || subject.length > 500) return { error: 'Add a subject (up to 500 characters).' }
  if (!text) return { error: 'Write the message.' }
  if (text.length > MAX_BODY) return { error: 'The message is too long.' }
  return { subject, body: text }
}

/** How many more bulk emails may go today. */
export function remainingToday(limit: number, sentToday: number): number {
  return Math.max(0, limit - sentToday)
}

export function unsubscribeFooter(url: string): string {
  return `\n\nDon't want these emails? Unsubscribe: ${url}`
}

/** Lowercase, valid addresses only; for the do-not-email list. */
export function cleanSuppressionEmails(raw: unknown, max = 500): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,;]+/) : []
  return [...new Set(list.filter((x): x is string => typeof x === 'string').map((x) => x.trim().toLowerCase()).filter(isEmail))].slice(0, max)
}
