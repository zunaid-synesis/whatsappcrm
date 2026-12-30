import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import {
  claimPendingExecution,
  expireAwaitingReplies,
  requeueStalledExecutions,
  resumePendingExecution,
} from '@/lib/automations/engine'
import type { AutomationContext } from '@/lib/automations/engine'
import { runMeetingReminders } from '@/lib/calendar/reminders'
import { runCalendarSync } from '@/lib/calendar/sync/run'
import { runMorningDigests } from '@/lib/calendar/morning'
import { runLeadSourceSync } from '@/lib/leads/sources/run'
import { runTaskReminders } from '@/lib/tasks/server'
import { runEmailCampaigns } from '@/lib/bulk-email/server'
import { runEmailAutomations } from '@/lib/email-automations/server'

// Room for the calendar sync pass (it stops starting work after ~25s).
export const maxDuration = 60

/**
 * Drain due `automation_pending_executions` rows. Meant to be hit
 * on a schedule (Vercel Cron / external pinger) — requires a shared
 * secret via the `x-cron-secret` header to match
 * `AUTOMATION_CRON_SECRET`.
 *
 * The claim step (status = 'running') serves as a simple lock so
 * overlapping invocations don't double-process rows. Best-effort
 * only; expensive SELECT ... FOR UPDATE is avoided in favor of a
 * two-step UPDATE-by-id.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  }
  // `x-cron-secret` for external pingers; Vercel Cron can't set custom
  // headers and instead sends `Authorization: Bearer $CRON_SECRET`, so
  // accept that too (set CRON_SECRET to the same value on Vercel).
  const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  const supplied = request.headers.get('x-cron-secret') ?? bearer ?? ''
  const suppliedBuf = Buffer.from(supplied)
  const expectedBuf = Buffer.from(expected)
  if (
    suppliedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Close out wait_for_reply runs whose 24h reply window lapsed. The
  // webhook already refuses to resume them; this just settles their
  // status and explains the outcome on the log.
  const expired = await expireAwaitingReplies()
  // Meeting reminders ride on this cron so no extra job is needed.
  const reminders = await runMeetingReminders()
  const calendars = await runCalendarSync()
  const digests = await runMorningDigests()
  // Google Sheet rows and the Facebook Lead Ads safety-net check.
  const leadSources = await runLeadSourceSync()
  // CC4: due tasks (a lead's follow-up is a task) remind their person.
  const followUps = await runTaskReminders({ db: supabaseAdmin() })
  // CC12: next batch of any bulk email being sent.
  // Email automations that are due start their bulk send first, so it goes out in the same run.
  const emailAutomations = await runEmailAutomations({ budgetMs: 10_000 })
  const bulkEmails = await runEmailCampaigns({ budgetMs: 20_000 })
  const requeued = await requeueStalledExecutions()

  const admin = supabaseAdmin()
  const { data: due, error } = await admin
    .from('automation_pending_executions')
    .select('*')
    .eq('status', 'pending')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(50)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!due || due.length === 0) return NextResponse.json({ processed: 0, expired, requeued, reminders, calendars, digests, leadSources, followUps, bulkEmails, emailAutomations })

  let processed = 0
  for (const row of due) {
    if (!(await claimPendingExecution(row.id as string))) continue

    await resumePendingExecution({
      id: row.id as string,
      automation_id: row.automation_id as string,
      // account_id is NOT NULL on automation_pending_executions
      // post-017; the engine uses it for tenant-scoped lookups.
      account_id: row.account_id as string,
      user_id: row.user_id as string,
      contact_id: (row.contact_id as string | null) ?? null,
      log_id: (row.log_id as string | null) ?? null,
      parent_step_id: (row.parent_step_id as string | null) ?? null,
      branch: (row.branch as 'yes' | 'no' | null) ?? null,
      next_step_position: row.next_step_position as number,
      parked_step_id: (row.parked_step_id as string | null) ?? null,
      context: (row.context as AutomationContext) ?? {},
    })
    processed++
  }

  return NextResponse.json({ processed, expired, requeued, reminders, calendars, digests, leadSources, followUps, bulkEmails, emailAutomations })
}
