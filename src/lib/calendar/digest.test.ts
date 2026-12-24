import { describe, expect, it } from 'vitest'
import { buildDigestPrompt, dayBounds, digestDue, digestPushBody, meetingsHash, parseDigestReply, todayIn } from './digest'
import { parsePushPrefs } from '@/lib/push/prefs'

describe('digest helpers', () => {
  it('finds the local day and its bounds', () => {
    // 20:30 UTC on Jan 4 is already Jan 5 in Dhaka (+06).
    const now = Date.parse('2027-01-04T20:30:00Z')
    expect(todayIn('Asia/Dhaka', now)).toBe('2027-01-05')
    expect(todayIn('America/New_York', now)).toBe('2027-01-04')
    const b = dayBounds('2027-01-05', 'Asia/Dhaka')
    expect(new Date(b.start).toISOString()).toBe('2027-01-04T18:00:00.000Z')
    expect(b.end - b.start).toBe(86400_000)
  })

  it('hash changes only when meetings change', () => {
    const a = [{ id: 'a', starts_at: '2027-01-05T04:00:00Z' }, { id: 'b', starts_at: '2027-01-05T06:00:00Z' }]
    expect(meetingsHash(a)).toBe(meetingsHash([...a].reverse()))
    expect(meetingsHash(a)).not.toBe(meetingsHash([a[0], { id: 'b', starts_at: '2027-01-05T07:00:00Z' }]))
    expect(meetingsHash(a)).not.toBe(meetingsHash([a[0]]))
  })

  it('builds a prompt with only the facts given', () => {
    const p = buildDigestPrompt(
      [{ id: 'm1', time: '10:00', title: 'Demo', contact: 'Rahim', company: 'Acme', email: null, stage: 'Proposal', dealValue: '5000 USD', answers: ['Team size: 20'], notes: null, lastMessages: ['Customer: Can you show reports?'] }],
      '2027-01-05',
    )
    expect(p.system).toContain('JSON')
    expect(p.user).toContain('id m1')
    expect(p.user).toContain('Rahim, Acme')
    expect(p.user).toContain('Deal stage: Proposal (5000 USD)')
    expect(p.user).toContain('Customer: Can you show reports?')
  })

  it('parses model replies, ignoring unknown ids and chatter', () => {
    const r = parseDigestReply('Sure!\n```json\n{"overview":"Two demos.","items":[{"id":"m1","summary":"Wants reports."},{"id":"zz","summary":"x"},{"id":"m2","summary":""}]}\n```', ['m1', 'm2'])
    expect(r.overview).toBe('Two demos.')
    expect([...r.summaries]).toEqual([['m1', 'Wants reports.']])
    expect(parseDigestReply('no json here', ['m1']).summaries.size).toBe(0)
    expect(parseDigestReply('{broken', ['m1']).overview).toBeNull()
  })

  it('writes the push body and decides when it is due', () => {
    const body = digestPushBody(
      [
        { starts_at: '2027-01-05T04:00:00Z', contact_name: 'Rahim', company: 'Acme', title: 'Demo' },
        { starts_at: '2027-01-05T08:30:00Z', contact_name: null, company: null, title: 'Team sync' },
      ],
      'Asia/Dhaka',
    )
    expect(body).toBe('10:00 Rahim (Acme), 14:30 Team sync')
    expect(digestDue(8 * 60 + 30, 8 * 60 + 30)).toBe(true)
    expect(digestDue(10 * 60 + 29, 8 * 60 + 30)).toBe(true)
    expect(digestDue(10 * 60 + 30, 8 * 60 + 30)).toBe(false)
    expect(digestDue(8 * 60, 8 * 60 + 30)).toBe(false)
  })

  it('reads the morning summary preference safely', () => {
    expect(parsePushPrefs(null).digest).toEqual({ enabled: false, time: '08:30', tz: 'UTC' })
    expect(parsePushPrefs({ digest: { enabled: true, time: '07:15', tz: 'Asia/Dhaka' } }).digest).toEqual({ enabled: true, time: '07:15', tz: 'Asia/Dhaka' })
    expect(parsePushPrefs({ digest: { enabled: 'yes', time: '7am', tz: 'Mars/Base' } }).digest).toEqual({ enabled: false, time: '08:30', tz: 'UTC' })
  })
})
