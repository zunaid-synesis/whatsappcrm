/**
 * Booking page settings: weekly hours, days off, meeting types. Pure
 * validation shared by the API and the settings editor.
 */
import { isValidTimeZone, minutesOf } from './tz'

export type DayKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' // 0 = Sunday
export const DAY_KEYS: DayKey[] = ['1', '2', '3', '4', '5', '6', '0'] // Mon first in the UI

export interface TimeRange {
  start: string // 'HH:MM'
  end: string // 'HH:MM', or '24:00'
}

export type WeeklyHours = Partial<Record<DayKey, TimeRange[]>>

export interface DateOverride {
  date: string // 'YYYY-MM-DD'
  /** Empty = the whole day off. */
  ranges: TimeRange[]
}

export interface MeetingTypeInput {
  id?: string
  slug: string
  name: string
  description: string | null
  duration_min: number
  slot_step_min: number
  buffer_before_min: number
  buffer_after_min: number
  min_notice_min: number
  max_days_ahead: number
  require_email: boolean
  ask_company: boolean
  enabled: boolean
}

export interface BookingPageInput {
  slug: string
  title: string
  welcome_text: string | null
  enabled: boolean
  timezone: string
  weekly_hours: WeeklyHours
  date_overrides: DateOverride[]
  fixed_meeting_url: string | null
  meeting_types: MeetingTypeInput[]
  /** Confirmations and reminders in the customer's chat (Sprint 7). */
  notify_customer: boolean
  /** Reminder times, minutes before the start. */
  reminder_offsets_min: number[]
  /** Approved WhatsApp template for outside the 24-hour window. */
  wa_template: { name: string; language: string | null } | null
  /** Bookings wait for the host to accept them (demo requests). */
  require_approval: boolean
}

export const DEFAULT_WEEKLY_HOURS: WeeklyHours = {
  '1': [{ start: '09:00', end: '17:00' }],
  '2': [{ start: '09:00', end: '17:00' }],
  '3': [{ start: '09:00', end: '17:00' }],
  '4': [{ start: '09:00', end: '17:00' }],
  '0': [{ start: '09:00', end: '17:00' }],
}

export const DEFAULT_MEETING_TYPE: MeetingTypeInput = {
  slug: 'demo',
  name: 'Product demo',
  description: null,
  duration_min: 30,
  slot_step_min: 30,
  buffer_before_min: 0,
  buffer_after_min: 10,
  min_notice_min: 120,
  max_days_ahead: 30,
  require_email: false,
  ask_company: true,
  enabled: true,
}

/** Words that can't be a page slug (they'd read as app routes). */
const RESERVED_SLUGS = new Set(['manage', 'api', 'admin', 'settings', 'book', 'login', 'new'])

const TIME = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
}

export function isValidPageSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) && !RESERVED_SLUGS.has(slug)
}

export function isValidTypeSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)
}

/** https link, or null. Rejects anything that isn't http(s). */
export function cleanMeetingUrl(v: unknown): string | null | undefined {
  if (v === null || v === undefined || v === '') return null
  if (typeof v !== 'string' || v.length > 500) return undefined
  try {
    const u = new URL(v.trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

function parseRanges(raw: unknown): TimeRange[] | null {
  if (!Array.isArray(raw) || raw.length > 6) return null
  const out: TimeRange[] = []
  for (const r of raw) {
    const start = (r as TimeRange)?.start
    const end = (r as TimeRange)?.end
    if (typeof start !== 'string' || typeof end !== 'string' || !TIME.test(start) || !TIME.test(end)) return null
    if (start === '24:00' || minutesOf(end) <= minutesOf(start)) return null
    out.push({ start, end })
  }
  out.sort((a, b) => minutesOf(a.start) - minutesOf(b.start))
  for (let i = 1; i < out.length; i++) {
    if (minutesOf(out[i].start) < minutesOf(out[i - 1].end)) return null // overlap
  }
  return out
}

function int(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string }

export function validateBookingPage(raw: unknown): Validation<BookingPageInput> {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Invalid settings' }
  const r = raw as Record<string, unknown>
  if (!isValidPageSlug(r.slug)) {
    return { ok: false, error: 'Link name: 3–40 lowercase letters, digits or dashes.' }
  }
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 120) : ''
  const welcome = typeof r.welcome_text === 'string' && r.welcome_text.trim() ? r.welcome_text.trim().slice(0, 1000) : null
  if (!isValidTimeZone(r.timezone)) return { ok: false, error: 'Choose a valid time zone.' }
  const url = cleanMeetingUrl(r.fixed_meeting_url)
  if (url === undefined) return { ok: false, error: 'Meeting link must start with https://' }

  const weekly: WeeklyHours = {}
  const wh = (r.weekly_hours && typeof r.weekly_hours === 'object' ? r.weekly_hours : {}) as Record<string, unknown>
  for (const k of Object.keys(wh)) {
    if (!/^[0-6]$/.test(k)) return { ok: false, error: 'Invalid weekly hours' }
    const ranges = parseRanges(wh[k])
    if (!ranges) return { ok: false, error: 'Weekly hours: each range must end after it starts, without overlaps.' }
    if (ranges.length) weekly[k as DayKey] = ranges
  }

  const overrides: DateOverride[] = []
  if (!Array.isArray(r.date_overrides) || r.date_overrides.length > 200) {
    if (r.date_overrides !== undefined) return { ok: false, error: 'Invalid days off' }
  } else {
    const seen = new Set<string>()
    for (const o of r.date_overrides) {
      const date = (o as DateOverride)?.date
      if (typeof date !== 'string' || !DATE.test(date) || seen.has(date)) return { ok: false, error: 'Invalid days off' }
      const ranges = parseRanges((o as DateOverride).ranges ?? [])
      if (!ranges) return { ok: false, error: 'Invalid hours on a special day' }
      seen.add(date)
      overrides.push({ date, ranges })
    }
    overrides.sort((a, b) => a.date.localeCompare(b.date))
  }

  if (!Array.isArray(r.meeting_types) || r.meeting_types.length === 0 || r.meeting_types.length > 10) {
    return { ok: false, error: 'Add between 1 and 10 meeting types.' }
  }
  const types: MeetingTypeInput[] = []
  const slugs = new Set<string>()
  for (const t of r.meeting_types as Record<string, unknown>[]) {
    const name = typeof t?.name === 'string' ? t.name.trim() : ''
    if (!name || name.length > 80) return { ok: false, error: 'Each meeting type needs a name (up to 80 characters).' }
    const slug = typeof t.slug === 'string' && t.slug ? t.slug : slugify(name)
    if (!isValidTypeSlug(slug) || slugs.has(slug)) return { ok: false, error: `Meeting type "${name}": link name must be unique.` }
    slugs.add(slug)
    const duration = int(t.duration_min, 5, 480)
    const step = int(t.slot_step_min, 5, 240)
    const bb = int(t.buffer_before_min, 0, 240)
    const ba = int(t.buffer_after_min, 0, 240)
    const notice = int(t.min_notice_min, 0, 43200)
    const ahead = int(t.max_days_ahead, 1, 365)
    if ([duration, step, bb, ba, notice, ahead].some((v) => v === null)) {
      return { ok: false, error: `Meeting type "${name}": check the durations.` }
    }
    types.push({
      id: typeof t.id === 'string' && /^[0-9a-f-]{36}$/i.test(t.id) ? t.id : undefined,
      slug,
      name,
      description: typeof t.description === 'string' && t.description.trim() ? t.description.trim().slice(0, 500) : null,
      duration_min: duration!,
      slot_step_min: step!,
      buffer_before_min: bb!,
      buffer_after_min: ba!,
      min_notice_min: notice!,
      max_days_ahead: ahead!,
      require_email: t.require_email === true,
      ask_company: t.ask_company !== false,
      enabled: t.enabled !== false,
    })
  }

  return {
    ok: true,
    value: {
      slug: r.slug,
      title,
      welcome_text: welcome,
      enabled: r.enabled === true,
      timezone: r.timezone as string,
      weekly_hours: weekly,
      date_overrides: overrides,
      fixed_meeting_url: url,
      meeting_types: types,
      notify_customer: r.notify_customer !== false,
      reminder_offsets_min: cleanReminderOffsets(r.reminder_offsets_min),
      wa_template: cleanWaTemplate(r.wa_template),
      require_approval: r.require_approval !== false,
    },
  }
}

/** Allowed reminder times (minutes before), most four, nearest first. */
export const REMINDER_OPTIONS = [15, 30, 60, 120, 240, 1440, 2880] as const

export function cleanReminderOffsets(raw: unknown): number[] {
  if (raw === undefined) return [1440, 60]
  if (!Array.isArray(raw)) return []
  const allowed = new Set<number>(REMINDER_OPTIONS)
  return [...new Set(raw.filter((n): n is number => typeof n === 'number' && allowed.has(n)))]
    .sort((a, b) => b - a)
    .slice(0, 4)
}

export function cleanWaTemplate(raw: unknown): { name: string; language: string | null } | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return null
  const language = typeof r.language === 'string' && /^[A-Za-z_-]{2,15}$/.test(r.language) ? r.language : null
  return { name, language }
}
