import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { cleanIcalUrl, parseIcalBusy } from './ical'
import { isPrivateAddress } from './safe-fetch'
import { toBooking, verifyCalendlySignature } from './calendly'
import { checkOAuthState, newOAuthState } from './oauth-state'
import { writeTarget, type ConnectionRow } from './index'
import { isFeedToken } from '../feed'

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//test//EN',
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Dhaka',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0600',
  'TZOFFSETTO:+0600',
  'TZNAME:+06',
  'END:STANDARD',
  'END:VTIMEZONE',
  // Weekly on Mondays 10:00–11:00 Dhaka, 4 times; the 2nd moved, the 3rd cancelled.
  'BEGIN:VEVENT',
  'UID:weekly@x',
  'DTSTART;TZID=Asia/Dhaka:20270104T100000',
  'DTEND;TZID=Asia/Dhaka:20270104T110000',
  'RRULE:FREQ=WEEKLY;COUNT=4',
  'EXDATE;TZID=Asia/Dhaka:20270118T100000',
  'SUMMARY:Standup',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:weekly@x',
  'RECURRENCE-ID;TZID=Asia/Dhaka:20270111T100000',
  'DTSTART;TZID=Asia/Dhaka:20270111T150000',
  'DTEND;TZID=Asia/Dhaka:20270111T160000',
  'SUMMARY:Standup (moved)',
  'END:VEVENT',
  // Free, cancelled and all-day: ignored.
  'BEGIN:VEVENT',
  'UID:free@x',
  'DTSTART:20270105T040000Z',
  'DTEND:20270105T050000Z',
  'TRANSP:TRANSPARENT',
  'SUMMARY:Focus (free)',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:cancel@x',
  'DTSTART:20270106T040000Z',
  'DTEND:20270106T050000Z',
  'STATUS:CANCELLED',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:allday@x',
  'DTSTART;VALUE=DATE:20270107',
  'DTEND;VALUE=DATE:20270108',
  'SUMMARY:Holiday',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:utc@x',
  'DTSTART:20270108T090000Z',
  'DTEND:20270108T093000Z',
  'SUMMARY:Call',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

describe('parseIcalBusy', () => {
  const from = Date.parse('2027-01-01T00:00:00Z')
  const to = Date.parse('2027-02-01T00:00:00Z')
  it('expands repeats with exceptions and skips free / cancelled / all-day', () => {
    const items = parseIcalBusy(ICS, from, to).map((i) => [new Date(i.start).toISOString(), new Date(i.end).toISOString(), i.title])
    expect(items).toEqual([
      ['2027-01-04T04:00:00.000Z', '2027-01-04T05:00:00.000Z', 'Standup'],
      ['2027-01-08T09:00:00.000Z', '2027-01-08T09:30:00.000Z', 'Call'],
      ['2027-01-11T09:00:00.000Z', '2027-01-11T10:00:00.000Z', 'Standup (moved)'],
      ['2027-01-25T04:00:00.000Z', '2027-01-25T05:00:00.000Z', 'Standup'],
    ])
  })
  it('keeps only the window', () => {
    expect(parseIcalBusy(ICS, Date.parse('2027-01-20T00:00:00Z'), to)).toHaveLength(1)
  })
})

describe('link and address checks', () => {
  it('accepts https and webcal links to public hosts only', () => {
    expect(cleanIcalUrl('webcal://p01-caldav.icloud.com/published/2/abc')).toBe('https://p01-caldav.icloud.com/published/2/abc')
    expect(cleanIcalUrl('https://calendar.google.com/calendar/ical/x/private-y/basic.ics')).toMatch(/^https:/)
    for (const bad of ['http://example.com/a.ics', 'https://localhost/a', 'https://10.0.0.1/a', 'https://user:pw@example.com/a', 'https://intranet/a', 'ftp://x.com', 42]) {
      expect(cleanIcalUrl(bad)).toBeNull()
    }
  })
  it('spots private addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0']) {
      expect(isPrivateAddress(ip)).toBe(true)
    }
    for (const ip of ['8.8.8.8', '142.250.1.1', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false)
  })
  it('checks feed tokens and OAuth state', () => {
    expect(isFeedToken('a'.repeat(43))).toBe(true)
    expect(isFeedToken('a'.repeat(42))).toBe(false)
    const { state, cookie } = newOAuthState('google')
    expect(checkOAuthState('google', cookie, state)).toBe(true)
    expect(checkOAuthState('microsoft', cookie, state)).toBe(false)
    expect(checkOAuthState('google', cookie, `${state}x`)).toBe(false)
    expect(checkOAuthState('google', undefined, state)).toBe(false)
  })
})

describe('calendly', () => {
  it('verifies webhook signatures within 5 minutes', () => {
    const body = '{"event":"invitee.created"}'
    const t = Math.floor(Date.now() / 1000)
    const sig = createHmac('sha256', 'key').update(`${t}.${body}`).digest('hex')
    expect(verifyCalendlySignature(`t=${t},v1=${sig}`, body, 'key')).toBe(true)
    expect(verifyCalendlySignature(`t=${t},v1=${sig}`, `${body} `, 'key')).toBe(false)
    expect(verifyCalendlySignature(`t=${t},v1=${sig}`, body, 'other')).toBe(false)
    expect(verifyCalendlySignature(`t=${t - 600},v1=${sig}`, body, 'key')).toBe(false)
    expect(verifyCalendlySignature(null, body, 'key')).toBe(false)
  })
  it('shapes a booking from a webhook payload', () => {
    const b = toBooking(
      { uri: 'https://api.calendly.com/scheduled_events/E1', name: 'Intro call', start_time: '2027-01-04T04:00:00Z', end_time: '2027-01-04T04:30:00Z', status: 'active', location: { join_url: 'https://zoom.us/j/1' } },
      { name: 'Rahim', email: 'r@x.com', text_reminder_number: '+8801712345678', timezone: 'Asia/Dhaka', status: 'active', questions_and_answers: [{ question: 'Company?', answer: 'Acme' }] },
    )
    expect(b).toMatchObject({ name: 'Intro call', status: 'active', joinUrl: 'https://zoom.us/j/1', inviteePhone: '+8801712345678', answers: [{ question: 'Company?', answer: 'Acme' }] })
    expect(toBooking({ uri: 'x', start_time: '2027-01-04T04:00:00Z', end_time: '2027-01-04T04:30:00Z' }, { status: 'canceled' })?.status).toBe('canceled')
    expect(toBooking({ uri: 'x', start_time: 'a', end_time: 'b' }, null)).toBeNull()
    expect(toBooking({}, null)).toBeNull()
  })
})

describe('writeTarget', () => {
  const c = (provider: ConnectionRow['provider'], patch: Partial<ConnectionRow> = {}) =>
    ({ id: provider, provider, write_events: true, status: 'active', ...patch }) as ConnectionRow
  it('prefers Google, then Outlook, only when writing is on and healthy', () => {
    expect(writeTarget([c('microsoft'), c('google')])?.provider).toBe('google')
    expect(writeTarget([c('microsoft'), c('google', { write_events: false })])?.provider).toBe('microsoft')
    expect(writeTarget([c('google', { status: 'error' }), c('ical')])).toBeNull()
  })
})
