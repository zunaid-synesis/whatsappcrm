/**
 * Time-zone helpers built on Intl (no extra dependency). All "local"
 * values are wall-clock strings in a named IANA zone; all instants are
 * Date / epoch milliseconds in UTC.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>()

function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    dtfCache.set(tz, f)
  }
  return f
}

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) return false
  try {
    dtf(tz)
    return true
  } catch {
    return false
  }
}

export interface LocalParts {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
  /** 0 = Sunday */
  weekday: number
}

/** Wall-clock parts of instant `ms` in zone `tz`. */
export function localParts(ms: number, tz: string): LocalParts {
  const parts = dtf(tz).formatToParts(new Date(ms))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  const year = get('year')
  const month = get('month')
  const day = get('day')
  return {
    year,
    month,
    day,
    hour: get('hour') % 24,
    minute: get('minute'),
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
  }
}

/** Offset of `tz` from UTC at instant `ms`, in milliseconds. */
export function tzOffsetMs(ms: number, tz: string): number {
  const p = localParts(ms, tz)
  const sec = new Date(ms).getUTCSeconds()
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, sec)
  return asUtc - (ms - (ms % 1000))
}

/**
 * The instant at which the wall clock in `tz` shows `date` `time`.
 * In a DST gap (a time that doesn't exist) it moves forward; in an
 * overlap it picks the first occurrence.
 */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  const off1 = tzOffsetMs(guess, tz)
  const ms = guess - off1
  const off2 = tzOffsetMs(ms, tz)
  if (off2 === off1) return ms
  // The offset changed between the guess and the answer: try the other
  // offset. If the wall clock still doesn't match, the time falls in a
  // DST gap; the first answer is then the moment just after the jump.
  const alt = guess - off2
  const p = localParts(alt, tz)
  return p.hour === h % 24 && p.minute === mi ? alt : ms
}

/** 'YYYY-MM-DD' of instant `ms` in `tz`. */
export function localDate(ms: number, tz: string): string {
  const p = localParts(ms, tz)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

/** 'YYYY-MM-DD' plus `n` days (calendar arithmetic, zone-free). */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

/** Day of week (0 = Sunday) of a 'YYYY-MM-DD'. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

export function hhmm(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}
