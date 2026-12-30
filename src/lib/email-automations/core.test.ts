import { describe, expect, it } from 'vitest'
import { cleanAutomationInput, nextRunAt } from './core'
import { cleanAppUserFilter } from '@/lib/app-users/audience'
import { planRecipients } from '@/lib/bulk-email/core'

const NOW = Date.parse('2026-12-30T06:00:00Z')
const base = { name: ' Welcome  new ', audience: 'app_users', subject: 'Hi', body: 'Hello', mode: 'new', filter: { signed_within: 7, junk: 1 } }

describe('email automations', () => {
  it('cleans the input', () => {
    const r = cleanAutomationInput(base, NOW)
    expect(r).toMatchObject({ input: { name: 'Welcome new', audience: 'app_users', filter: { signed_within: 7 }, mode: 'new', send_at: null, body_html: null } })
    expect(cleanAutomationInput({ ...base, audience: 'everyone' }, NOW)).toEqual({ error: expect.stringMatching(/leads or app users/) })
    expect(cleanAutomationInput({ ...base, subject: '' }, NOW)).toEqual({ error: expect.any(String) })
    expect(cleanAutomationInput({ ...base, mode: 'once', send_at: '2020-01-01T00:00:00Z' }, NOW)).toMatchObject({ input: { send_at: new Date(NOW).toISOString() } })
    expect(cleanAutomationInput({ ...base, audience: 'leads', filter: { saved_filter_id: 'nope' } }, NOW)).toMatchObject({ input: { filter: { definition: { op: 'and', groups: [] } } } })
  })

  it('works out the next run', () => {
    expect(nextRunAt({ status: 'draft', mode: 'new', send_at: null, last_run_at: null }, NOW)).toBeNull()
    expect(nextRunAt({ status: 'active', mode: 'once', send_at: null, last_run_at: null }, NOW)).toBe(new Date(NOW).toISOString())
    expect(nextRunAt({ status: 'active', mode: 'once', send_at: '2027-01-02T09:00:00.000Z', last_run_at: null }, NOW)).toBe('2027-01-02T09:00:00.000Z')
    expect(nextRunAt({ status: 'active', mode: 'once', send_at: null, last_run_at: '2026-12-30T05:00:00Z' }, NOW)).toBeNull()
    expect(nextRunAt({ status: 'active', mode: 'new', send_at: null, last_run_at: '2026-12-30T05:30:00Z' }, NOW)).toBe('2026-12-30T06:30:00.000Z')
  })

  it('keeps only known app user filters', () => {
    expect(cleanAppUserFilter({ q: '  acme ', source: 'x', linked: 'no', signed_from: '2026-12-01', signed_to: 'bad', inactive_for: '30', event: 'Meeting Created', event_within: 0 })).toEqual({ q: 'acme', linked: 'no', signed_from: '2026-12-01', inactive_for: 30, event: 'Meeting Created' })
  })

  it('emails app users who are not contacts yet', () => {
    const r = planRecipients(
      [
        { app_user_id: 'u1', lead_id: null, contact_id: null, name: 'A', email: 'A@x.com' },
        { lead_id: 'l1', contact_id: null, name: 'B', email: 'b@x.com' },
        { app_user_id: 'u2', lead_id: null, contact_id: null, name: 'C', email: 'a@x.com' },
      ],
      new Set(),
    )
    expect(r.map((x) => [x.email, x.status, x.skip_reason])).toEqual([
      ['a@x.com', 'queued', null],
      ['b@x.com', 'skipped', 'no_contact'],
      ['a@x.com', 'skipped', 'duplicate'],
    ])
  })
})
