import ICAL from 'ical.js'

export interface ExternalBusyItem {
  start: number
  end: number
  title: string | null
  /** The event's id in the source calendar (for skipping our own copies). */
  externalId?: string | null
}

const MAX_OCCURRENCES = 5000

/**
 * Busy times between `fromMs` and `toMs` from an iCalendar document:
 * repeating events expanded (with their moved/cancelled exceptions),
 * time zones from its VTIMEZONEs. Skipped: cancelled events, events
 * marked free (TRANSP:TRANSPARENT), and all-day events unless they
 * explicitly say busy (holidays and birthdays shouldn't block a day).
 */
export function parseIcalBusy(text: string, fromMs: number, toMs: number): ExternalBusyItem[] {
  const root = new ICAL.Component(ICAL.parse(text))
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    try {
      ICAL.TimezoneService.register(new ICAL.Timezone(vtz))
    } catch {
      /* a broken zone falls back to floating time */
    }
  }

  const vevents = root.getAllSubcomponents('vevent')
  // Moved or cancelled single occurrences of a repeating event.
  const exceptions = new Map<string, InstanceType<typeof ICAL.Event>[]>()
  const masters: InstanceType<typeof ICAL.Event>[] = []
  for (const ve of vevents) {
    const ev = new ICAL.Event(ve)
    if (ve.hasProperty('recurrence-id')) {
      const list = exceptions.get(ev.uid) ?? []
      list.push(ev)
      exceptions.set(ev.uid, list)
    } else {
      masters.push(ev)
    }
  }

  const out: ExternalBusyItem[] = []
  const busyFlags = (ve: InstanceType<typeof ICAL.Component>) => {
    const status = String(ve.getFirstPropertyValue('status') ?? '').toUpperCase()
    const transp = String(ve.getFirstPropertyValue('transp') ?? '').toUpperCase()
    return { cancelled: status === 'CANCELLED', free: transp === 'TRANSPARENT', opaque: transp === 'OPAQUE' }
  }
  const push = (
    ve: InstanceType<typeof ICAL.Component>,
    start: InstanceType<typeof ICAL.Time>,
    end: InstanceType<typeof ICAL.Time>,
    title: string | null,
    uid: string,
  ) => {
    const f = busyFlags(ve)
    if (f.cancelled || f.free) return
    if (start.isDate && !f.opaque) return
    const s = start.toJSDate().getTime()
    let e = end.toJSDate().getTime()
    if (!(e > s)) e = s + (start.isDate ? 86400_000 : 0)
    if (!(e > s) || e <= fromMs || s >= toMs) return
    out.push({ start: s, end: e, title, externalId: uid })
  }

  for (const ev of masters) {
    const title = ev.summary ? String(ev.summary).slice(0, 300) : null
    const exs = exceptions.get(ev.uid) ?? []
    for (const ex of exs) ev.relateException(ex)
    if (!ev.isRecurring()) {
      push(ev.component, ev.startDate, ev.endDate, title, ev.uid)
      continue
    }
    const it = ev.iterator()
    let next: InstanceType<typeof ICAL.Time> | null
    let n = 0
    while ((next = it.next()) && n++ < MAX_OCCURRENCES) {
      if (next.toJSDate().getTime() >= toMs) break
      const d = ev.getOccurrenceDetails(next)
      if (d.endDate.toJSDate().getTime() <= fromMs) continue
      push(d.item.component, d.startDate, d.endDate, d.item.summary ? String(d.item.summary).slice(0, 300) : title, ev.uid)
    }
  }
  // Exceptions whose master isn't in the file still count.
  const masterUids = new Set(masters.map((m) => m.uid))
  for (const [uid, exs] of exceptions) {
    if (masterUids.has(uid)) continue
    for (const ex of exs) push(ex.component, ex.startDate, ex.endDate, ex.summary ? String(ex.summary).slice(0, 300) : null, uid)
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Only https (or webcal) links to public hosts may be fetched. */
export function cleanIcalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim()
  if (/^webcals?:\/\//i.test(s)) s = s.replace(/^webcals?:\/\//i, 'https://')
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null
  const host = u.hostname.toLowerCase()
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d+\.\d+\.\d+\.\d+$/.test(host) ||
    host.includes(':') ||
    !host.includes('.')
  ) {
    return null
  }
  return u.toString().slice(0, 2000)
}
