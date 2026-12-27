/**
 * Per-person push notification choices (profiles.push_prefs) and the
 * pure rules that decide who gets a push for a new customer message.
 * No database or browser code here, so it is easy to test.
 */

export type PushChannel = 'whatsapp' | 'messenger'
export type PushScope = 'all' | 'mine'

export interface PushPrefs {
  /** Which inboxes notify. */
  channels: Record<PushChannel, boolean>
  /** 'all' = every new message; 'mine' = assigned to me or unassigned. */
  scope: PushScope
  /** Show "New message" instead of the text (lock-screen privacy). */
  hidePreview: boolean
  /** Stay quiet while the AI agent is answering the conversation. */
  skipWhenAi: boolean
  /** Meeting alerts: new, moved and cancelled bookings, and reminders. */
  meetings: boolean
  /** New leads from Facebook / Google Sheets (mine, or the pool). */
  leads: boolean
  /** A push when one of my leads' follow-up time arrives. */
  followUps: boolean
  /** Optional quiet hours in the person's own time zone. */
  quiet: { enabled: boolean; start: string; end: string; tz: string }
  /** Optional morning push listing today's meetings, at `time` in `tz`. */
  digest: { enabled: boolean; time: string; tz: string }
}

export const DEFAULT_PUSH_PREFS: PushPrefs = {
  channels: { whatsapp: true, messenger: true },
  scope: 'all',
  hidePreview: false,
  skipWhenAi: false,
  meetings: true,
  leads: true,
  followUps: true,
  quiet: { enabled: false, start: '22:00', end: '08:00', tz: 'UTC' },
  digest: { enabled: false, time: '08:30', tz: 'UTC' },
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const TZ = /^[A-Za-z0-9_+\-/]{1,64}$/

function isValidTimeZone(tz: string): boolean {
  if (!TZ.test(tz)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/**
 * Read whatever is stored (or sent by a client) into a complete, safe
 * PushPrefs. Unknown keys are dropped; bad values fall back to defaults.
 */
export function parsePushPrefs(raw: unknown): PushPrefs {
  const d = DEFAULT_PUSH_PREFS
  if (!raw || typeof raw !== 'object') return structuredClone(d)
  const r = raw as Record<string, unknown>
  const ch = (r.channels && typeof r.channels === 'object' ? r.channels : {}) as Record<string, unknown>
  const q = (r.quiet && typeof r.quiet === 'object' ? r.quiet : {}) as Record<string, unknown>
  const dg = (r.digest && typeof r.digest === 'object' ? r.digest : {}) as Record<string, unknown>
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
  return {
    channels: {
      whatsapp: bool(ch.whatsapp, d.channels.whatsapp),
      messenger: bool(ch.messenger, d.channels.messenger),
    },
    scope: r.scope === 'mine' ? 'mine' : 'all',
    hidePreview: bool(r.hidePreview, d.hidePreview),
    skipWhenAi: bool(r.skipWhenAi, d.skipWhenAi),
    meetings: bool(r.meetings, d.meetings),
    leads: bool(r.leads, d.leads),
    followUps: bool(r.followUps, d.followUps),
    quiet: {
      enabled: bool(q.enabled, d.quiet.enabled),
      start: typeof q.start === 'string' && TIME.test(q.start) ? q.start : d.quiet.start,
      end: typeof q.end === 'string' && TIME.test(q.end) ? q.end : d.quiet.end,
      tz: typeof q.tz === 'string' && isValidTimeZone(q.tz) ? q.tz : d.quiet.tz,
    },
    digest: {
      enabled: bool(dg.enabled, d.digest.enabled),
      time: typeof dg.time === 'string' && TIME.test(dg.time) ? dg.time : d.digest.time,
      tz: typeof dg.tz === 'string' && isValidTimeZone(dg.tz) ? dg.tz : d.digest.tz,
    },
  }
}

/** Minutes since midnight of `now` in time zone `tz`. */
export function localMinutes(now: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0)
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
  return (h % 24) * 60 + m
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** True when `now` falls inside the person's quiet hours. */
export function inQuietHours(prefs: PushPrefs, now: Date): boolean {
  const q = prefs.quiet
  if (!q.enabled) return false
  const start = toMinutes(q.start)
  const end = toMinutes(q.end)
  if (start === end) return false
  const cur = localMinutes(now, q.tz)
  // 22:00 → 08:00 wraps past midnight.
  return start < end ? cur >= start && cur < end : cur >= start || cur < end
}

export interface PushMember {
  userId: string
  prefs: PushPrefs
}

export interface PushConversationFacts {
  channel: PushChannel
  assignedAgentId: string | null
  /** The AI agent will answer this message (on and not paused here). */
  aiHandling: boolean
}

/** People in the workspace who should get a push for this message. */
export function selectRecipients(
  members: PushMember[],
  conv: PushConversationFacts,
  now: Date,
): PushMember[] {
  return members.filter(({ userId, prefs }) => {
    if (!prefs.channels[conv.channel]) return false
    if (prefs.scope === 'mine' && conv.assignedAgentId && conv.assignedAgentId !== userId) return false
    if (prefs.skipWhenAi && conv.aiHandling) return false
    if (inQuietHours(prefs, now)) return false
    return true
  })
}
