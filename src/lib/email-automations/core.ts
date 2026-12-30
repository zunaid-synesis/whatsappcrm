/** Email automations (marketing email): pure rules. */

import { cleanAppUserFilter, type AppUserFilter } from '@/lib/app-users/audience'
import { cleanCampaignInput } from '@/lib/bulk-email/core'
import { isValidTimeZone } from '@/lib/calendar/tz'

export type Audience = 'leads' | 'app_users'
export type Mode = 'once' | 'new'
export type AutomationStatus = 'draft' | 'active' | 'paused' | 'done'

/** How often a "keep sending to new people" automation looks for new matches. */
export const CHECK_EVERY_MINUTES = 60

export interface AutomationInput {
  name: string
  audience: Audience
  /** Leads: { saved_filter_id } or { definition }. App users: an AppUserFilter. */
  filter: Record<string, unknown>
  subject: string
  body: string
  body_html: string | null
  template_id: string | null
  mode: Mode
  send_at: string | null
  tz: string
}

export function cleanAutomationInput(raw: Record<string, unknown> | null, now = Date.now()): { input: AutomationInput } | { error: string } {
  const r = raw ?? {}
  const name = typeof r.name === 'string' ? r.name.trim().replace(/\s+/g, ' ') : ''
  if (!name || name.length > 100) return { error: 'Give the automation a name (up to 100 characters).' }
  const audience = r.audience === 'app_users' ? 'app_users' : r.audience === 'leads' ? 'leads' : null
  if (!audience) return { error: 'Choose who it emails: leads or app users.' }
  const content = cleanCampaignInput(r)
  if ('error' in content) return content
  const mode = r.mode === 'new' ? 'new' : r.mode === 'once' ? 'once' : null
  if (!mode) return { error: 'Choose when it sends.' }
  let send_at: string | null = null
  if (mode === 'once' && r.send_at) {
    const t = Date.parse(String(r.send_at))
    if (!Number.isFinite(t)) return { error: 'Pick a valid send time.' }
    if (t > now + 366 * 86_400_000) return { error: 'Pick a send time within a year.' }
    send_at = new Date(Math.max(t, now)).toISOString()
  }
  const tz = typeof r.tz === 'string' && isValidTimeZone(r.tz) ? r.tz : 'UTC'
  let filter: Record<string, unknown>
  if (audience === 'app_users') filter = cleanAppUserFilter(r.filter) as Record<string, unknown>
  else {
    const f = (r.filter && typeof r.filter === 'object' ? r.filter : {}) as Record<string, unknown>
    if (typeof f.saved_filter_id === 'string' && /^[0-9a-f-]{36}$/i.test(f.saved_filter_id)) filter = { saved_filter_id: f.saved_filter_id }
    else if (f.definition && typeof f.definition === 'object') filter = { definition: f.definition }
    else filter = { definition: { op: 'and', groups: [] } }
  }
  return { input: { name, audience, filter, subject: content.subject, body: content.body, body_html: content.html, template_id: content.template_id, mode, send_at, tz } }
}

/** When an automation next runs, given what it is and when it last ran. */
export function nextRunAt(a: { status: AutomationStatus; mode: Mode; send_at: string | null; last_run_at: string | null }, now = Date.now()): string | null {
  if (a.status !== 'active') return null
  if (a.mode === 'once') return a.last_run_at ? null : a.send_at ?? new Date(now).toISOString()
  return a.last_run_at ? new Date(Math.max(now, Date.parse(a.last_run_at) + CHECK_EVERY_MINUTES * 60_000)).toISOString() : new Date(now).toISOString()
}

export type { AppUserFilter }
