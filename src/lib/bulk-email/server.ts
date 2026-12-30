/** CC12 bulk email on the server: build the recipient list, send in batches, cancel. */

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { siteOrigin } from '@/lib/calendar/notify'
import { EmailError, loadEmailConfig, sendEmail } from '@/lib/email/server'
import type { FilterLead } from '@/lib/filters/server'
import { BATCH, planRecipients, remainingToday, type Candidate, type PlannedRecipient } from './core'
import { signUnsubscribe } from './unsubscribe'

const DAY = 86_400_000

export async function suppressedAmong(db: SupabaseClient, accountId: string, emails: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  const list = [...new Set(emails.filter(Boolean))]
  for (let i = 0; i < list.length; i += 200) {
    const { data } = await db.from('email_suppressions').select('email').eq('account_id', accountId).in('email', list.slice(i, i + 200))
    for (const r of data ?? []) out.add(r.email as string)
  }
  return out
}

/** Filter rows → people to email (the lead's address, else its contact's). */
export async function planFromLeads(db: SupabaseClient, accountId: string, rows: FilterLead[]): Promise<PlannedRecipient[]> {
  const needContact = rows.filter((r) => !r.email && r.contact_id).map((r) => r.contact_id as string)
  const contactEmail = new Map<string, string | null>()
  for (let i = 0; i < needContact.length; i += 200) {
    const { data } = await db.from('contacts').select('id, email').eq('account_id', accountId).in('id', needContact.slice(i, i + 200))
    for (const c of data ?? []) contactEmail.set(c.id as string, (c.email as string | null) ?? null)
  }
  const candidates: Candidate[] = rows.map((r) => ({ lead_id: r.id, contact_id: r.contact_id, name: r.name, email: r.email ?? (r.contact_id ? contactEmail.get(r.contact_id) ?? null : null) }))
  const suppressed = await suppressedAmong(db, accountId, candidates.map((c) => (c.email ?? '').trim().toLowerCase()))
  return planRecipients(candidates, suppressed)
}

/**
 * App users → people to email. One who is a lead is emailed as that lead's contact (so the email
 * shows on the lead); anyone else straight to their own address.
 */
export async function planFromAppUsers(db: SupabaseClient, accountId: string, users: { id: string; name: string | null; email: string | null; lead_id: string | null }[]): Promise<PlannedRecipient[]> {
  const leadIds = [...new Set(users.map((u) => u.lead_id).filter((x): x is string => !!x))]
  const contactOf = new Map<string, string | null>()
  for (let i = 0; i < leadIds.length; i += 200) {
    const { data } = await db.from('leads').select('id, contact_id').eq('account_id', accountId).in('id', leadIds.slice(i, i + 200))
    for (const l of data ?? []) contactOf.set(l.id as string, (l.contact_id as string | null) ?? null)
  }
  const candidates: Candidate[] = users.map((u) => ({ app_user_id: u.id, lead_id: u.lead_id, contact_id: u.lead_id ? contactOf.get(u.lead_id) ?? null : null, name: u.name, email: u.email }))
  const suppressed = await suppressedAmong(db, accountId, candidates.map((c) => (c.email ?? '').trim().toLowerCase()))
  return planRecipients(candidates, suppressed)
}

export async function createCampaign(db: SupabaseClient, a: { accountId: string; userId: string | null; subject: string; body: string; html?: string | null; templateId?: string | null; planned: PlannedRecipient[]; audience?: 'leads' | 'app_users'; automationId?: string | null }): Promise<string> {
  const queued = a.planned.filter((p) => p.status === 'queued').length
  const { data, error } = await db
    .from('email_campaigns')
    .insert({ account_id: a.accountId, audience: a.audience ?? 'leads', automation_id: a.automationId ?? null, created_by: a.userId, subject: a.subject, body: a.body, body_html: a.html ?? null, template_id: a.templateId ?? null, status: queued ? 'sending' : 'done', total: a.planned.length, skipped: a.planned.length - queued, finished_at: queued ? null : new Date().toISOString() })
    .select('id')
    .single()
  if (error) throw error
  const id = data.id as string
  for (let i = 0; i < a.planned.length; i += 500) {
    const { error: e } = await db.from('email_campaign_recipients').insert(
      a.planned.slice(i, i + 500).map((p) => ({ campaign_id: id, account_id: a.accountId, lead_id: p.lead_id, contact_id: p.contact_id, app_user_id: p.app_user_id ?? null, email: p.email || '-', name: p.name?.slice(0, 200) ?? null, status: p.status, skip_reason: p.skip_reason })),
    )
    if (e) throw e
  }
  return id
}

async function recount(db: SupabaseClient, campaignId: string): Promise<{ queued: number; sending: number }> {
  const count = async (status: string) => (await db.from('email_campaign_recipients').select('id', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', status)).count ?? 0
  const [sent, failed, skipped, queued, sending] = await Promise.all(['sent', 'failed', 'skipped', 'queued', 'sending'].map(count))
  const done = queued === 0 && sending === 0
  await db
    .from('email_campaigns')
    .update({ sent, failed, skipped, updated_at: new Date().toISOString(), ...(done ? { status: 'done', finished_at: new Date().toISOString() } : {}) })
    .eq('id', campaignId)
    .eq('status', 'sending')
  return { queued, sending }
}

/** Send the next batch of one campaign, within the workspace's daily limit. Returns emails sent. */
export async function sendCampaignBatch(db: SupabaseClient, campaign: { id: string; account_id: string; created_by: string | null; subject: string; body: string; body_html?: string | null }, deadline: number): Promise<number> {
  const config = await loadEmailConfig(db, campaign.account_id)
  if (!config) {
    await db.from('email_campaigns').update({ status: 'failed', error: 'Email is not set up (Settings → Email).', finished_at: new Date().toISOString() }).eq('id', campaign.id)
    return 0
  }
  const { data: limitRow } = await db.from('email_config').select('daily_limit').eq('account_id', campaign.account_id).maybeSingle()
  const since = new Date(Date.now() - DAY).toISOString()
  const { count: sentToday } = await db.from('email_campaign_recipients').select('id', { count: 'exact', head: true }).eq('account_id', campaign.account_id).eq('status', 'sent').gte('sent_at', since)
  const room = Math.min(BATCH, remainingToday(Number(limitRow?.daily_limit ?? 300), sentToday ?? 0))
  if (room <= 0) return 0

  // Put back rows a crashed run left half-done.
  await db.from('email_campaign_recipients').update({ status: 'queued', claimed_at: null }).eq('campaign_id', campaign.id).eq('status', 'sending').lt('claimed_at', new Date(Date.now() - 15 * 60_000).toISOString())
  const { data: next } = await db.from('email_campaign_recipients').select('id').eq('campaign_id', campaign.id).eq('status', 'queued').order('created_at').limit(room)
  if (!next?.length) {
    await recount(db, campaign.id)
    return 0
  }
  const { data: claimed } = await db
    .from('email_campaign_recipients')
    .update({ status: 'sending', claimed_at: new Date().toISOString() })
    .in('id', next.map((r) => r.id as string))
    .eq('status', 'queued')
    .select('id, lead_id, contact_id, app_user_id, email, name')
  const rows = (claimed ?? []) as { id: string; lead_id: string | null; contact_id: string | null; app_user_id: string | null; email: string; name: string | null }[]
  // Someone may have unsubscribed since the list was made.
  const stop = await suppressedAmong(db, campaign.account_id, rows.map((r) => r.email))
  let sent = 0
  const origin = siteOrigin()
  for (const r of rows) {
    if (stop.has(r.email) || (!r.contact_id && !r.app_user_id)) {
      await db.from('email_campaign_recipients').update({ status: 'skipped', skip_reason: stop.has(r.email) ? 'suppressed' : 'no_contact' }).eq('id', r.id)
      continue
    }
    if (Date.now() > deadline) {
      await db.from('email_campaign_recipients').update({ status: 'queued', claimed_at: null }).eq('id', r.id)
      continue
    }
    try {
      const saved = await sendEmail(db, {
        accountId: campaign.account_id,
        userId: campaign.created_by,
        contactId: r.contact_id,
        leadId: r.lead_id,
        appUserId: r.app_user_id,
        to: r.contact_id ? null : r.email,
        toName: r.name,
        subject: campaign.subject,
        text: campaign.body,
        html: campaign.body_html ?? null,
        automated: true,
        campaignId: campaign.id,
        unsubscribeUrl: `${origin}/api/email/unsubscribe?t=${signUnsubscribe(campaign.account_id, r.email)}`,
      })
      await db.from('email_campaign_recipients').update({ status: 'sent', sent_at: new Date().toISOString(), email_id: saved.id }).eq('id', r.id)
      sent += 1
    } catch (err) {
      const message = err instanceof EmailError ? err.message : 'Could not send.'
      await db.from('email_campaign_recipients').update({ status: 'failed', error: message.slice(0, 500) }).eq('id', r.id)
      // A bad key or sender stops the whole send rather than failing everyone.
      if (err instanceof EmailError && (err.code === 'not_configured' || /api key|verified sender/i.test(err.message))) {
        await db.from('email_campaigns').update({ status: 'failed', error: message.slice(0, 500), finished_at: new Date().toISOString() }).eq('id', campaign.id)
        await db.from('email_campaign_recipients').update({ status: 'queued', claimed_at: null }).eq('campaign_id', campaign.id).eq('status', 'sending')
        break
      }
    }
  }
  await recount(db, campaign.id)
  return sent
}

/** Cron pass over every campaign still sending. Never throws. */
export async function runEmailCampaigns(opts: { db?: SupabaseClient; budgetMs?: number } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const deadline = Date.now() + (opts.budgetMs ?? 25_000)
  let sent = 0
  try {
    const { data } = await db.from('email_campaigns').select('id, account_id, created_by, subject, body, body_html').eq('status', 'sending').order('created_at').limit(10)
    for (const c of (data ?? []) as { id: string; account_id: string; created_by: string | null; subject: string; body: string; body_html?: string | null }[]) {
      if (Date.now() > deadline) break
      sent += await sendCampaignBatch(db, c, deadline)
    }
  } catch (err) {
    console.warn('[bulk email] run failed:', (err as Error)?.message)
  }
  return sent
}

export async function cancelCampaign(db: SupabaseClient, accountId: string, id: string): Promise<boolean> {
  const { data } = await db.from('email_campaigns').update({ status: 'cancelled', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id).eq('account_id', accountId).eq('status', 'sending').select('id')
  if (!data?.length) return false
  await db.from('email_campaign_recipients').update({ status: 'skipped', skip_reason: 'cancelled' }).eq('campaign_id', id).eq('status', 'queued')
  await recount(db, id)
  return true
}
