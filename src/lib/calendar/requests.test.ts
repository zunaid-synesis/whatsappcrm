import { describe, expect, it } from 'vitest'
import { customerMessage, dueReminderOffsets, hostAlert, templateValues, type NoticeFacts } from './messages'
import { checkAccept, notNotifiedText } from './requests'

const facts: NoticeFacts = {
  guestName: 'Rahim Uddin',
  typeName: 'Product demo',
  hostName: 'Zunaid',
  startsAt: '2026-12-30T07:00:00Z',
  timezone: 'Asia/Dhaka',
  meetingUrl: 'https://meet.example.com/x',
  manageUrl: 'https://app/book/manage/tok',
  bookUrl: 'https://app/book/zunaid/demo',
}
const pending = { ...facts, pending: true }

describe('demo request messages', () => {
  it('a request says it is waiting and never shows the join link', () => {
    const m = customerMessage('requested', pending)
    expect(m).toContain('got your request')
    expect(m).toContain('Change or withdraw: https://app/book/manage/tok')
    expect(m).not.toContain('meet.example.com')
  })
  it('accepted carries the join link', () => {
    const m = customerMessage('accepted', facts)
    expect(m).toContain('confirmed')
    expect(m).toContain('Join: https://meet.example.com/x')
  })
  it('declined links to pick another time', () => {
    const m = customerMessage('declined', pending)
    expect(m).toContain('To pick another time: https://app/book/zunaid/demo')
    expect(m).not.toContain('meet.example.com')
    expect(customerMessage('declined', { ...pending, bookUrl: null })).toContain('Reply here')
  })
  it('moving or withdrawing a request says so', () => {
    expect(customerMessage('rescheduled', pending)).toContain('your request has moved')
    expect(customerMessage('rescheduled', pending)).not.toContain('Join:')
    expect(customerMessage('cancelled', pending)).toContain('withdrawn')
  })
  it('templates get no join link while pending', () => {
    expect(templateValues(pending, 4)[3]).toBe('-')
    expect(templateValues(facts, 4)[3]).toBe('https://meet.example.com/x')
  })
  it('alerts the host about a request', () => {
    const a = hostAlert('requested', { guestName: 'Rahim', typeName: 'Product demo', startsAt: facts.startsAt, hostTimezone: 'Asia/Dhaka' })
    expect(a.title).toBe('Demo request: Rahim')
  })
})

describe('checkAccept', () => {
  const now = Date.parse('2026-12-28T00:00:00Z')
  const base = { status: 'requested', startsAt: facts.startsAt, seenStartsAt: facts.startsAt, now, hasLink: true }
  it('accepts a waiting, future, unchanged request with a link', () => {
    expect(checkAccept(base)).toEqual({ ok: true })
    // Same instant written differently still matches.
    expect(checkAccept({ ...base, seenStartsAt: '2026-12-30T07:00:00.000+00:00' })).toEqual({ ok: true })
  })
  it('refuses answered, past, moved or linkless requests', () => {
    expect(checkAccept({ ...base, status: 'scheduled' })).toEqual({ ok: false, reason: 'not_requested' })
    expect(checkAccept({ ...base, now: Date.parse('2026-12-31T00:00:00Z') })).toEqual({ ok: false, reason: 'past' })
    expect(checkAccept({ ...base, seenStartsAt: '2026-12-30T08:00:00Z' })).toEqual({ ok: false, reason: 'moved' })
    expect(checkAccept({ ...base, seenStartsAt: null })).toEqual({ ok: false, reason: 'moved' })
    expect(checkAccept({ ...base, hasLink: false })).toEqual({ ok: false, reason: 'no_link' })
  })
})

describe('reminders after accepting', () => {
  it('count from when the request was accepted', () => {
    const m = { startsAt: '2026-12-30T07:00:00Z', createdAt: '2026-12-20T00:00:00Z' }
    const now = Date.parse('2026-12-29T08:00:00Z') // under a day before
    expect(dueReminderOffsets(m, [1440], now)).toEqual([1440])
    // Accepted only 2 hours before the start: no "in 1 day" reminder.
    expect(dueReminderOffsets({ ...m, acceptedAt: '2026-12-30T05:00:00Z' }, [1440], now)).toEqual([])
  })
})

describe('notNotifiedText', () => {
  it('explains a missing message', () => {
    expect(notNotifiedText('sent', null)).toBeNull()
    expect(notNotifiedText('skipped', 'Outside WhatsApp’s 24-hour window and no template chosen')).toContain('24-hour')
    expect(notNotifiedText('failed', null)).toBe('The message could not be sent.')
  })
})
