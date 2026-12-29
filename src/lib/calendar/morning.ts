import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { localMinutes, parsePushPrefs } from '@/lib/push/prefs'
import { notifyUserPush } from '@/lib/push/send'
import { digestDue, loadDayMeetings, morningPush, todayIn } from './digest'
import { addDays, minutesOf, zonedToUtc } from './tz'
import { leadLabel } from '@/lib/leads/core'

/**
 * Cron pass: send each person who asked for it a push with today's
 * meetings, once per local day, at (or soon after) their chosen time.
 * Days with no meetings send nothing. Never throws; returns pushes sent.
 */
export async function runMorningDigests(opts: { db?: SupabaseClient; now?: Date } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const now = opts.now ?? new Date()
  let sent = 0
  try {
    const { data } = await db.from('profiles').select('user_id, push_prefs').eq('push_prefs->digest->>enabled', 'true').limit(500)
    for (const p of (data ?? []) as { user_id: string; push_prefs: unknown }[]) {
      const prefs = parsePushPrefs(p.push_prefs)
      if (!prefs.digest.enabled) continue
      const tz = prefs.digest.tz
      if (!digestDue(localMinutes(now, tz), minutesOf(prefs.digest.time))) continue
      const day = todayIn(tz, now.getTime())
      // Claim today's push first so overlapping cron runs send it once.
      await db.from('meeting_digests').upsert({ user_id: p.user_id, day, tz }, { onConflict: 'user_id,day', ignoreDuplicates: true })
      const { data: claimed } = await db
        .from('meeting_digests')
        .update({ pushed_at: now.toISOString() })
        .eq('user_id', p.user_id)
        .eq('day', day)
        .is('pushed_at', null)
        .select('user_id')
      if (!claimed?.length) continue
      const rows = await loadDayMeetings(db, p.user_id, day, tz)
      const meetings = rows.map((r) => ({ starts_at: r.starts_at, contact_name: r.contact?.name ?? r.guest_name, company: r.contact?.company ?? null, title: r.title }))
      // My leads due for a follow-up by the end of today (overdue included).
      const { data: due } = await db
        .from('leads')
        .select('name, phone, email')
        .eq('owner_id', p.user_id)
        .lt('follow_up_at', new Date(zonedToUtc(addDays(day, 1), '00:00', tz)).toISOString())
        .order('follow_up_at', { ascending: true })
        .limit(50)
      const followUps = ((due ?? []) as { name: string | null; phone: string | null; email: string | null }[]).map(leadLabel)
      // CC11: other open tasks due today and leads assigned since midnight.
      const dayStart = new Date(zonedToUtc(day, '00:00', tz)).toISOString()
      const dayEnd = new Date(zonedToUtc(addDays(day, 1), '00:00', tz)).toISOString()
      const [{ count: tasks }, { count: newLeads }] = await Promise.all([
        db.from('tasks').select('id', { count: 'exact', head: true }).eq('assignee_id', p.user_id).eq('status', 'open').neq('source', 'follow_up').lt('due_at', dayEnd),
        db.from('leads').select('id', { count: 'exact', head: true }).eq('owner_id', p.user_id).gte('claimed_at', dayStart),
      ])
      const push = morningPush(meetings, followUps, tz, { tasks: tasks ?? 0, newLeads: newLeads ?? 0 })
      if (!push) continue
      sent += await notifyUserPush({
        db,
        userId: p.user_id,
        kind: 'digest',
        now,
        // CC11: the morning push opens My day.
        payload: { ...push, tag: `digest-${day}`, url: '/my-day' },
      })
    }
  } catch (err) {
    console.warn('[digest] morning pushes failed:', (err as Error)?.message)
  }
  return sent
}
