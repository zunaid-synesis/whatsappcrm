import { describe, expect, it } from 'vitest'
import { cleanCampaignInput, cleanSuppressionEmails, planRecipients, remainingToday, summarize } from './core'
import { maskEmail, signUnsubscribe, verifyUnsubscribe } from './unsubscribe'
import { fillPlaceholders } from '@/lib/email/core'

describe('planRecipients', () => {
  it('sends once per address and never to suppressed ones', () => {
    const rows = planRecipients(
      [
        { lead_id: '1', contact_id: 'c1', name: 'A', email: 'A@x.com ' },
        { lead_id: '2', contact_id: 'c2', name: 'B', email: 'a@x.com' },
        { lead_id: '3', contact_id: 'c3', name: 'C', email: 'stop@x.com' },
        { lead_id: '4', contact_id: 'c4', name: 'D', email: null },
        { lead_id: '5', contact_id: null, name: 'E', email: 'e@x.com' },
        { lead_id: '6', contact_id: 'c6', name: 'F', email: 'f@x.com' },
      ],
      new Set(['stop@x.com']),
    )
    expect(rows.map((r) => r.skip_reason)).toEqual([null, 'duplicate', 'suppressed', 'no_email', 'no_contact', null])
    expect(rows[0].email).toBe('a@x.com')
    const s = summarize(rows)
    expect(s.sending).toBe(2)
    expect(s.skipped).toMatchObject({ duplicate: 1, suppressed: 1, no_email: 1, no_contact: 1 })
  })
})

describe('input checks', () => {
  it('needs a subject and message', () => {
    expect(cleanCampaignInput({ subject: ' ', body: 'x' })).toHaveProperty('error')
    expect(cleanCampaignInput({ subject: 'Hi', body: '' })).toHaveProperty('error')
    expect(cleanCampaignInput({ subject: ' Hi ', body: 'Hello\r\n' })).toEqual({ subject: 'Hi', body: 'Hello', html: null, template_id: null })
  })
  it('cleans do-not-email input and counts room', () => {
    expect(cleanSuppressionEmails('A@x.com, bad; b@y.org a@x.com')).toEqual(['a@x.com', 'b@y.org'])
    expect(remainingToday(300, 250)).toBe(50)
    expect(remainingToday(300, 400)).toBe(0)
  })
  it('placeholders take a fallback when empty', () => {
    expect(fillPlaceholders('Hi {{contact.first_name|there}}!', { name: null })).toBe('Hi there!')
    expect(fillPlaceholders('Hi {{ contact.first_name | there }}!', { name: 'Ana Lima' })).toBe('Hi Ana!')
    expect(fillPlaceholders('{{contact.company}}.', { company: 'Acme' })).toBe('Acme.')
  })
})

describe('unsubscribe tokens', () => {
  const key = Buffer.alloc(32, 7)
  const acc = '00000000-0000-0000-0000-00000000acc0'
  it('round-trip and refuse changes', () => {
    const t = signUnsubscribe(acc, 'Ana@X.com', key)
    expect(verifyUnsubscribe(t, key)).toEqual({ accountId: acc, email: 'ana@x.com' })
    const [b] = t.split('.')
    const forged = `${Buffer.from(`${acc}|other@x.com`).toString('base64url')}.${t.split('.')[1]}`
    expect(verifyUnsubscribe(forged, key)).toBeNull()
    expect(verifyUnsubscribe(`${b}.AAAA`, key)).toBeNull()
    expect(verifyUnsubscribe(t, Buffer.alloc(32, 8))).toBeNull()
    expect(verifyUnsubscribe(undefined, key)).toBeNull()
  })
  it('masks addresses', () => {
    expect(maskEmail('ana@x.com')).toBe('a**@x.com')
  })
})
