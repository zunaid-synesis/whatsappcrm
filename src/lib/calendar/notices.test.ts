import { describe, expect, it } from 'vitest'
import { signBookingLink, verifyBookingLink } from './link-token'
import {
  countPlaceholders,
  customerMessage,
  dueReminderOffsets,
  formatLead,
  formatWhen,
  hostAlert,
  templateValues,
  type NoticeFacts,
} from './messages'
import { cleanReminderOffsets, cleanWaTemplate } from './availability'

const KEY = Buffer.alloc(32, 7)
const C = '11111111-2222-4333-8444-555555555555'
const V = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const NOW = Date.parse('2026-12-24T06:00:00Z')

describe('booking link token', () => {
  it('round-trips and is 70 chars', () => {
    const tok = signBookingLink({ contactId: C, conversationId: V }, NOW, KEY)
    expect(tok).toMatch(/^[A-Za-z0-9_-]{70}$/)
    const c = verifyBookingLink(tok, NOW + 1000, KEY)
    expect(c?.contactId).toBe(C)
    expect(c?.conversationId).toBe(V)
  })
  it('rejects tampering, another key and expiry', () => {
    const tok = signBookingLink({ contactId: C, conversationId: V }, NOW, KEY)
    const flipped = (tok[5] === 'A' ? 'B' : 'A')
    expect(verifyBookingLink(tok.slice(0, 5) + flipped + tok.slice(6), NOW, KEY)).toBeNull()
    expect(verifyBookingLink(tok, NOW, Buffer.alloc(32, 8))).toBeNull()
    expect(verifyBookingLink(tok, NOW + 31 * 86400_000, KEY)).toBeNull()
    expect(verifyBookingLink('short', NOW, KEY)).toBeNull()
    expect(verifyBookingLink(undefined, NOW, KEY)).toBeNull()
  })
  it('refuses bad ids', () => {
    expect(() => signBookingLink({ contactId: 'x', conversationId: V }, NOW, KEY)).toThrow()
  })
})

const facts: NoticeFacts = {
  guestName: 'Rahim Uddin',
  typeName: 'Product demo',
  hostName: 'Zunaid',
  startsAt: '2026-12-26T07:00:00Z',
  timezone: 'Asia/Dhaka',
  meetingUrl: 'https://meet.example.com/x',
  manageUrl: 'https://app/book/manage/tok',
  bookUrl: 'https://app/book/zunaid',
}

describe('messages', () => {
  it('formats times in the customer zone', () => {
    expect(formatWhen(facts.startsAt, 'Asia/Dhaka')).toMatch(/Sat.*26 Dec.*1:00\s?pm/i)
    expect(formatLead(1440)).toBe('1 day')
    expect(formatLead(60)).toBe('1 hour')
    expect(formatLead(120)).toBe('2 hours')
    expect(formatLead(15)).toBe('15 minutes')
  })
  it('builds each customer message', () => {
    const c = customerMessage('confirmation', facts)
    expect(c).toContain('Hi Rahim,')
    expect(c).toContain('Product demo with Zunaid')
    expect(c).toContain('(Asia/Dhaka)')
    expect(c).toContain('Join: https://meet.example.com/x')
    expect(c).toContain('Change or cancel: https://app/book/manage/tok')
    expect(customerMessage('reminder', { ...facts, minutesBefore: 60 })).toContain('starts in 1 hour')
    expect(customerMessage('rescheduled', facts)).toContain('New time')
    const x = customerMessage('cancelled', facts)
    expect(x).toContain('cancelled')
    expect(x).toContain('https://app/book/zunaid')
    expect(x).not.toContain('Join:')
    expect(customerMessage('confirmation', { ...facts, meetingUrl: null, manageUrl: null })).not.toMatch(/Join|Change/)
  })
  it('fills template values to the placeholder count', () => {
    expect(countPlaceholders('Hi {{1}}, {{2}} at {{3}}. {{1}}')).toBe(3)
    expect(countPlaceholders(null)).toBe(0)
    const v = templateValues(facts, 3)
    expect(v).toHaveLength(3)
    expect(v[0]).toBe('Rahim')
    expect(templateValues(facts, 9)).toHaveLength(5)
    expect(templateValues(facts, 0)).toEqual([])
  })
  it('writes host alerts in the host zone', () => {
    expect(hostAlert('booked', { guestName: 'Rahim', typeName: 'Demo', startsAt: facts.startsAt, hostTimezone: 'Asia/Dhaka' }).title).toBe(
      'New booking: Rahim',
    )
    expect(
      hostAlert('cancelled', { guestName: 'Rahim', typeName: 'Demo', startsAt: facts.startsAt, hostTimezone: 'UTC', reason: 'Busy' }).body,
    ).toContain('"Busy"')
    expect(
      hostAlert('reminder', { guestName: 'Rahim', typeName: 'Demo', startsAt: facts.startsAt, hostTimezone: 'UTC', minutesBefore: 60 }).title,
    ).toBe('In 1 hour: Rahim')
  })
})

describe('dueReminderOffsets', () => {
  const start = Date.parse('2026-12-26T07:00:00Z')
  const m = { startsAt: new Date(start).toISOString(), createdAt: '2026-12-20T00:00:00Z' }
  const H = 3600_000
  it('is due once the lead time passes', () => {
    expect(dueReminderOffsets(m, [1440, 60], start - 25 * H)).toEqual([])
    expect(dueReminderOffsets(m, [1440, 60], start - 23 * H)).toEqual([1440])
    expect(dueReminderOffsets(m, [1440, 60], start - 0.5 * H)).toEqual([60])
    expect(dueReminderOffsets(m, [1440, 60], start + 1000)).toEqual([])
  })
  it('skips reminders for bookings made after that point', () => {
    const late = { ...m, createdAt: new Date(start - 3 * H).toISOString() }
    expect(dueReminderOffsets(late, [1440, 60], start - 2 * H)).toEqual([])
    expect(dueReminderOffsets(late, [1440, 60], start - 0.5 * H)).toEqual([60])
  })
})

describe('settings cleaning', () => {
  it('keeps allowed reminder times, at most four, largest first', () => {
    expect(cleanReminderOffsets(undefined)).toEqual([1440, 60])
    expect(cleanReminderOffsets([60, 1440, 60, 7, 'x'])).toEqual([1440, 60])
    expect(cleanReminderOffsets([15, 30, 60, 120, 240])).toEqual([240, 120, 60, 30])
    expect(cleanReminderOffsets(null)).toEqual([])
  })
  it('accepts only real template names', () => {
    expect(cleanWaTemplate({ name: 'booking_confirm', language: 'en_US' })).toEqual({ name: 'booking_confirm', language: 'en_US' })
    expect(cleanWaTemplate({ name: 'Bad Name' })).toBeNull()
    expect(cleanWaTemplate({ name: 'ok', language: '<x>' })).toEqual({ name: 'ok', language: null })
    expect(cleanWaTemplate(null)).toBeNull()
  })
})
