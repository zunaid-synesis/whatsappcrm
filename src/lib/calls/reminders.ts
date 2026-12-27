import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { notifyUserPush } from '@/lib/push/send'
import { leadLabel } from '@/lib/leads/core'

/** Follow-ups missed by more than this (cron down) get no late push. */
const LATE_LIMIT_MS = 6 * 3600_000

/**
 * Cron pass: when a lead's follow-up time arrives, remind its owner
 * (in-app + push). Each follow-up time is reminded once. Never throws.
 */
export async function runFollowUpReminders(opts: { db?: SupabaseClient; now?: Date } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const now = opts.now ?? new Date()
  let sent = 0
  try {
    const { data } = await db
      .from('leads')
      .select('id, account_id, owner_id, contact_id, name, phone, email, company, follow_up_at')
      .not('owner_id', 'is', null)
      .is('follow_up_notified_at', null)
      .lte('follow_up_at', now.toISOString())
      .gte('follow_up_at', new Date(now.getTime() - LATE_LIMIT_MS).toISOString())
      .order('follow_up_at', { ascending: true })
      .limit(100)
    for (const lead of (data ?? []) as {
      id: string
      account_id: string
      owner_id: string
      contact_id: string | null
      name: string | null
      phone: string | null
      email: string | null
      company: string | null
    }[]) {
      // Claim it first so overlapping cron runs remind once.
      const { data: claimed } = await db
        .from('leads')
        .update({ follow_up_notified_at: now.toISOString() })
        .eq('id', lead.id)
        .is('follow_up_notified_at', null)
        .select('id')
      if (!claimed?.length) continue
      const who = leadLabel(lead)
      const title = `Follow up: ${who}`.slice(0, 200)
      const body = [lead.company, lead.phone].filter(Boolean).join(' · ') || 'Time to get back in touch'
      await db.from('notifications').insert({
        account_id: lead.account_id,
        user_id: lead.owner_id,
        type: 'lead_follow_up',
        lead_id: lead.id,
        contact_id: lead.contact_id,
        title,
        body,
      })
      await notifyUserPush({
        db,
        userId: lead.owner_id,
        kind: 'followup',
        now,
        payload: { title, body, url: `/leads?lead=${lead.id}`, tag: `followup-${lead.id}`, renotify: true },
      })
      sent++
    }
  } catch (err) {
    console.warn('[calls] follow-up reminders failed:', (err as Error)?.message)
  }
  return sent
}
