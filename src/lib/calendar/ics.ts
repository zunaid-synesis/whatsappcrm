/**
 * iCalendar (.ics) text for one or more meetings: the "Add to calendar"
 * download, and (Sprint 8) the subscription feed for Windows / Mac.
 */

export interface IcsEvent {
  uid: string
  start: number // epoch ms
  end: number
  title: string
  description?: string | null
  location?: string | null
  url?: string | null
  status?: 'CONFIRMED' | 'CANCELLED'
  updated?: number
  organizerName?: string | null
}

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** RFC 5545 text escaping. */
export function escapeIcsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

/** Fold lines longer than 75 octets (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= 75) return line
  const out: string[] = []
  let cur = ''
  let curLen = 0
  for (const ch of line) {
    const len = new TextEncoder().encode(ch).length
    if (curLen + len > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
      curLen = 0
    }
    cur += ch
    curLen += len
  }
  out.push(cur)
  return out.join('\r\n ')
}

export function buildIcs(events: IcsEvent[], opts: { calendarName?: string; method?: 'PUBLISH' } = {}): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//WACRM//Calendar//EN', 'CALSCALE:GREGORIAN', `METHOD:${opts.method ?? 'PUBLISH'}`]
  if (opts.calendarName) lines.push(`X-WR-CALNAME:${escapeIcsText(opts.calendarName)}`)
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${stamp(e.updated ?? Date.now())}`,
      `DTSTART:${stamp(e.start)}`,
      `DTEND:${stamp(e.end)}`,
      `SUMMARY:${escapeIcsText(e.title)}`,
    )
    if (e.description) lines.push(`DESCRIPTION:${escapeIcsText(e.description)}`)
    if (e.location) lines.push(`LOCATION:${escapeIcsText(e.location)}`)
    if (e.url && /^https?:\/\//.test(e.url)) lines.push(`URL:${e.url}`)
    if (e.organizerName) lines.push(`ORGANIZER;CN=${escapeIcsText(e.organizerName).replace(/:/g, '')}:mailto:noreply@invalid`)
    lines.push(`STATUS:${e.status ?? 'CONFIRMED'}`, 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** "Add to Google Calendar" link. */
export function googleCalendarLink(e: IcsEvent): string {
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: e.title,
    dates: `${stamp(e.start)}/${stamp(e.end)}`,
  })
  if (e.description) p.set('details', e.description)
  if (e.location) p.set('location', e.location)
  return `https://calendar.google.com/calendar/render?${p.toString()}`
}

/** "Add to Outlook" link (outlook.com / Microsoft 365 web). */
export function outlookCalendarLink(e: IcsEvent): string {
  const p = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: e.title,
    startdt: new Date(e.start).toISOString(),
    enddt: new Date(e.end).toISOString(),
  })
  if (e.description) p.set('body', e.description)
  if (e.location) p.set('location', e.location)
  return `https://outlook.live.com/calendar/0/deeplink/compose?${p.toString()}`
}
