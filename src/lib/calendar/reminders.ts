import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { dueReminderOffsets } from './messages'
import { alertHost, loadNoticeContext, noticeFacts, sendCustomerNotice, siteOrigin } from './notify'

/** Reminders look at most this far ahead (the largest choice is 2 days). */
const LOOKAHEAD_MS = 2 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000
const BATCH = 200

/**
 * Send due meeting reminders: to the customer in their chat (bookings
 * only) and to the host by push. Run from the existing cron every few
 * minutes; each reminder is claimed in meeting_notices first, so
 * overlapping runs never send one twice. Never throws.
 */
export async function runMeetingReminders(opts: { db?: SupabaseClient; now?: number } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const now = opts.now ?? Date.now()
  let sent = 0
  try {
    const { data: upcoming, error } = await db
      .from('meetings')
      .select('id, host_user_id, starts_at, created_at, accepted_at, source')
      .eq('status', 'scheduled')
      .gt('starts_at', new Date(now).toISOString())
      .lte('starts_at', new Date(now + LOOKAHEAD_MS).toISOString())
      .order('starts_at')
      .limit(BATCH)
    if (error || !upcoming?.length) return 0

    // Each host's reminder times.
    const hostIds = [...new Set(upcoming.map((m) => m.host_user_id as string))]
    const { data: pages } = await db.from('booking_pages').select('user_id, reminder_offsets_min').in('user_id', hostIds)
    const offsetsByHost = new Map<string, number[]>()
    for (const p of pages ?? []) offsetsByHost.set(p.user_id as string, (p.reminder_offsets_min as number[]) ?? [])

    const origin = siteOrigin()
    for (const m of upcoming) {
      const offsets = offsetsByHost.get(m.host_user_id as string) ?? [1440, 60]
      const [due] = dueReminderOffsets(
        { startsAt: m.starts_at as string, createdAt: m.created_at as string, acceptedAt: (m.accepted_at as string | null) ?? null },
        offsets,
        now,
      )
      if (!due) continue
      const kind = `reminder:${due}:${m.starts_at}`
      const ctx = await loadNoticeContext(db, m.id as string)
      if (!ctx) continue
      if (m.source === 'booking_page') {
        const r = await sendCustomerNotice(ctx, 'reminder', kind, noticeFacts(ctx, origin, { minutesBefore: due }), { db, now })
        if (r === 'duplicate') continue
        if (r === 'sent') sent++
        await alertHost(ctx, 'reminder', { db, minutesBefore: due })
      } else {
        // Internal meeting: only the host's push, still claimed once.
        const { data: claimed } = await db
          .from('meeting_notices')
          .upsert({ meeting_id: m.id, account_id: ctx.meeting.account_id, kind, status: 'sent', detail: 'Host only' }, {
            onConflict: 'meeting_id,kind',
            ignoreDuplicates: true,
          })
          .select('id')
        if (!claimed?.length) continue
        await alertHost(ctx, 'reminder', { db, minutesBefore: due })
      }
    }
  } catch (err) {
    console.warn('[booking] reminders failed:', (err as Error)?.message)
  }
  return sent
}
