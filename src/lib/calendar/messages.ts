/**
 * The chat messages sent to a customer about their meeting, and the
 * host's alert text. Pure functions: no I/O, easy to test.
 */

export type NoticeEvent = 'confirmation' | 'rescheduled' | 'cancelled' | 'reminder' | 'requested' | 'accepted' | 'declined'

export interface NoticeFacts {
  guestName: string
  /** The meeting type's name, e.g. "Product demo". */
  typeName: string
  hostName: string
  startsAt: string
  /** The customer's time zone (falls back to the host's). */
  timezone: string
  meetingUrl: string | null
  manageUrl: string | null
  /** Public booking page, for "book another time" after a cancel. */
  bookUrl: string | null
  /** Reminder: minutes before the start. */
  minutesBefore?: number
  /** Still waiting for the host to accept: no join link yet. */
  pending?: boolean
}

/** "Fri, 26 Dec, 1:00 pm" in `tz`. */
export function formatWhen(iso: string, tz: string, locale = 'en-GB'): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: tz,
  }).format(new Date(iso))
}

/** "1 hour", "1 day", "30 minutes", "2 hours". */
export function formatLead(minutes: number): string {
  if (minutes % 1440 === 0) {
    const d = minutes / 1440
    return `${d} day${d === 1 ? '' : 's'}`
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60
    return `${h} hour${h === 1 ? '' : 's'}`
  }
  return `${minutes} minutes`
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

export function customerMessage(event: NoticeEvent, f: NoticeFacts): string {
  const when = `${formatWhen(f.startsAt, f.timezone)} (${f.timezone})`
  const what = `${f.typeName} with ${f.hostName}`
  const join = f.meetingUrl && !f.pending ? `\nJoin: ${f.meetingUrl}` : ''
  const manage = f.manageUrl ? `\n${f.pending ? 'Change or withdraw' : 'Change or cancel'}: ${f.manageUrl}` : ''
  const hi = `Hi ${firstName(f.guestName)},`
  const another = f.bookUrl ? `\nTo pick another time: ${f.bookUrl}` : ''
  switch (event) {
    case 'requested':
      return `${hi} thanks, we got your request ⏳\n\n${what}\n📅 ${when}\n\nWe'll confirm here shortly and send the join link.${manage}`
    case 'accepted':
      return `${hi} your demo is confirmed ✅\n\n${what}\n📅 ${when}${join}${manage}`
    case 'declined':
      return `${hi} sorry, we can't do ${when} for ${what}.${another || '\nReply here and we will find another time.'}`
    case 'confirmation':
      return `${hi} your meeting is booked ✅\n\n${what}\n📅 ${when}${join}${manage}`
    case 'rescheduled':
      return f.pending
        ? `${hi} your request has moved 🔄\n\n${what}\n📅 New time: ${when}\n\nWe'll confirm here shortly.${manage}`
        : `${hi} your meeting has moved 🔄\n\n${what}\n📅 New time: ${when}${join}${manage}`
    case 'cancelled':
      return f.pending
        ? `${hi} your request for ${when} (${what}) is withdrawn.${another}`
        : `${hi} your meeting on ${when} (${what}) is cancelled.${another}`
    case 'reminder':
      return `${hi} a reminder ⏰ ${what} starts in ${formatLead(f.minutesBefore ?? 60)}.\n📅 ${when}${join}${manage}`
  }
}

/**
 * Values for an approved WhatsApp template, used outside the 24-hour
 * window: {{1}} name, {{2}} meeting, {{3}} date and time, {{4}} join
 * link, {{5}} change/cancel link. Only as many as the template has.
 */
export function templateValues(f: NoticeFacts, count: number): string[] {
  const all = [
    firstName(f.guestName),
    `${f.typeName} with ${f.hostName}`,
    `${formatWhen(f.startsAt, f.timezone)} (${f.timezone})`,
    (!f.pending && f.meetingUrl) || '-',
    f.manageUrl ?? f.bookUrl ?? '-',
  ]
  return all.slice(0, Math.max(0, Math.min(count, all.length)))
}

/** How many distinct {{n}} placeholders a template body has. */
export function countPlaceholders(body: string | null | undefined): number {
  if (!body) return 0
  return new Set(Array.from(body.matchAll(/\{\{\s*(\d+)\s*\}\}/g), (m) => m[1])).size
}

/** The host's alert (push + in-app). Times in the host's zone. */
export function hostAlert(
  event: 'booked' | 'requested' | 'rescheduled' | 'cancelled' | 'reminder',
  f: { guestName: string; typeName: string; startsAt: string; hostTimezone: string; minutesBefore?: number; reason?: string | null },
): { title: string; body: string } {
  const when = formatWhen(f.startsAt, f.hostTimezone)
  switch (event) {
    case 'booked':
      return { title: `New booking: ${f.guestName}`, body: `${f.typeName} · ${when}` }
    case 'requested':
      return { title: `Demo request: ${f.guestName}`, body: `${f.typeName} · ${when} · accept or decline it in the CRM` }
    case 'rescheduled':
      return { title: `Meeting moved: ${f.guestName}`, body: `${f.typeName} · now ${when}` }
    case 'cancelled':
      return {
        title: `Meeting cancelled: ${f.guestName}`,
        body: `${f.typeName} · ${when}${f.reason ? ` · "${f.reason.slice(0, 80)}"` : ''}`,
      }
    case 'reminder':
      return {
        title: `In ${formatLead(f.minutesBefore ?? 60)}: ${f.guestName}`,
        body: `${f.typeName} · ${when}`,
      }
  }
}

/**
 * Which reminders are due now for one meeting. A reminder is due once
 * `now` has passed `start - offset`, while the meeting hasn't started,
 * and only if the booking existed before that point (no "in 1 day"
 * reminder for a meeting booked two hours ahead).
 */
export function dueReminderOffsets(
  m: { startsAt: string; createdAt: string; acceptedAt?: string | null },
  offsets: number[],
  now: number,
): number[] {
  const start = Date.parse(m.startsAt)
  // A request counts from when it was accepted: a demo accepted two hours
  // ahead gets no "in 1 day" reminder.
  const created = Math.max(Date.parse(m.createdAt), m.acceptedAt ? Date.parse(m.acceptedAt) : 0)
  if (!(start > now)) return []
  return [...new Set(offsets)]
    .filter((o) => Number.isInteger(o) && o > 0)
    .filter((o) => now >= start - o * 60_000 && created < start - o * 60_000)
    // Only the closest due one: after a long outage don't send both.
    .sort((a, b) => a - b)
    .slice(0, 1)
}
