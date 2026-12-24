import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { afterMeetingChange } from '../notify'
import { CONNECTION_COLUMNS, reconcileMirrored, syncConnectionBusy, type ConnectionRow } from './index'
import { pullCalendly } from './calendly'

/** Each connection is synced by the cron at most this often. */
export const SYNC_EVERY_MS = 15 * 60_000

/**
 * The cron's calendar pass: refresh busy caches, pick up changes made in
 * Google / Outlook to our events, pull Calendly bookings. Stops starting
 * new work after `budgetMs`. Never throws.
 */
export async function runCalendarSync(opts: { db?: SupabaseClient; budgetMs?: number; now?: number } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const now = opts.now ?? Date.now()
  const deadline = Date.now() + (opts.budgetMs ?? 25_000)
  let done = 0
  try {
    const { data } = await db
      .from('calendar_connections')
      .select(CONNECTION_COLUMNS)
      .or(`last_synced_at.is.null,last_synced_at.lt.${new Date(now - SYNC_EVERY_MS).toISOString()}`)
      .order('last_synced_at', { ascending: true, nullsFirst: true })
      .limit(20)
    const reconciled = new Set<string>()
    for (const conn of (data ?? []) as ConnectionRow[]) {
      if (Date.now() > deadline) break
      try {
        if (conn.provider === 'calendly') {
          for (const c of await pullCalendly(db, conn, now)) {
            await afterMeetingChange(c.id, c.change, { skipCalendar: true })
          }
        } else {
          if (conn.check_busy) await syncConnectionBusy(db, conn, now)
          else await db.from('calendar_connections').update({ last_synced_at: new Date(now).toISOString() }).eq('id', conn.id)
          if ((conn.provider === 'google' || conn.provider === 'microsoft') && !reconciled.has(conn.user_id)) {
            reconciled.add(conn.user_id)
            for (const c of await reconcileMirrored(db, conn.user_id)) {
              // The host changed it in their own calendar: tell the customer.
              await afterMeetingChange(c.id, c.change, { skipCalendar: true, byHost: true })
            }
          }
        }
        done++
      } catch (err) {
        if (conn.provider === 'calendly') {
          await db
            .from('calendar_connections')
            .update({ status: 'error', last_error: ((err as Error).message || 'Sync failed').slice(0, 500), last_synced_at: new Date(now).toISOString() })
            .eq('id', conn.id)
        } else {
          // Don't retry a failing link on every cron run.
          await db.from('calendar_connections').update({ last_synced_at: new Date(now).toISOString() }).eq('id', conn.id)
        }
      }
    }
  } catch (err) {
    console.warn('[calendar] sync pass failed:', (err as Error)?.message)
  }
  return done
}
