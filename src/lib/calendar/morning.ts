import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { localMinutes, parsePushPrefs } from '@/lib/push/prefs'
import { notifyUserPush } from '@/lib/push/send'
import { digestDue, digestPushBody, loadDayMeetings, todayIn } from './digest'
import { minutesOf } from './tz'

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
      if (!rows.length) continue
      const meetings = rows.map((r) => ({ starts_at: r.starts_at, contact_name: r.contact?.name ?? r.guest_name, company: r.contact?.company ?? null, title: r.title }))
      sent += await notifyUserPush({
        db,
        userId: p.user_id,
        kind: 'digest',
        now,
        payload: {
          title: rows.length === 1 ? '1 meeting today' : `${rows.length} meetings today`,
          body: digestPushBody(meetings, tz),
          tag: `digest-${day}`,
          url: '/calendar',
        },
      })
    }
  } catch (err) {
    console.warn('[digest] morning pushes failed:', (err as Error)?.message)
  }
  return sent
}
