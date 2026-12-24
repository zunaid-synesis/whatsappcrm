import { describe, expect, it } from 'vitest'
import { cleanLeadInput, cleanPhone, cleanStages, entryStage, fillBlanks, followBucket } from './core'
import { buildRows, guessMapping, parseCsvGrid, rowProblem } from './import'
import { canEditLead, canSetOwner } from './access'

describe('lead input', () => {
  it('needs a phone or an email and cleans both', () => {
    expect(cleanLeadInput({ name: 'x' })).toEqual({ error: expect.any(String) })
    const r = cleanLeadInput({ name: '  Rahim   Uddin ', phone: '+880 1712-345678', email: 'R@X.COM', value: '1,500', answers: { Budget: '5k', '': 'x' } })
    expect(r).toEqual({ lead: expect.objectContaining({ name: 'Rahim Uddin', phone: '+8801712345678', email: 'r@x.com', value: 1500, answers: { Budget: '5k' } }) })
    expect(cleanLeadInput({ email: 'not-an-email' })).toEqual({ error: expect.any(String) })
    expect(cleanLeadInput({ phone: '01712345678', value: '-5' })).toEqual({ error: expect.any(String) })
  })
  it('cleans phone numbers', () => {
    expect(cleanPhone('00 44 20 7946 0958')).toBe('+442079460958')
    expect(cleanPhone('01712345678')).toBe('01712345678')
    expect(cleanPhone('12345')).toBeNull()
    expect(cleanPhone(8801712345678)).toBe('8801712345678')
  })
  it('fills only blanks on a repeat submission', () => {
    const incoming = { name: 'New', phone: '1', email: 'a@b.co', company: 'Acme', value: null, currency: null, follow_up_at: null, answers: { q: 'a2', r: 'b' } }
    expect(fillBlanks({ name: 'Old', phone: null, email: 'a@b.co', company: null, answers: { q: 'a1' } }, incoming)).toEqual({ phone: '1', company: 'Acme', answers: { q: 'a2', r: 'b' } })
  })
})

describe('stages', () => {
  it('validates the saved list', () => {
    expect(cleanStages([])).toEqual({ error: expect.any(String) })
    expect(cleanStages([{ name: 'Won', kind: 'won' }])).toEqual({ error: expect.any(String) })
    expect(cleanStages([{ name: 'A' }, { name: 'a' }])).toEqual({ error: expect.any(String) })
    const ok = cleanStages([{ name: ' New ', color: '#ffffff' }, { name: 'Done', kind: 'won', color: 'red' }])
    expect(ok).toEqual({ stages: [expect.objectContaining({ name: 'New', color: '#ffffff', kind: 'open' }), expect.objectContaining({ name: 'Done', kind: 'won' })] })
  })
  it('starts new leads in the first open stage', () => {
    expect(entryStage([{ id: 'w', kind: 'won', position: 0 }, { id: 'b', kind: 'open', position: 2 }, { id: 'a', kind: 'open', position: 1 }])?.id).toBe('a')
  })
  it('buckets follow-ups', () => {
    const now = 1_000_000
    expect(followBucket(null, now, now + 10)).toBe('none')
    expect(followBucket(new Date(now - 1).toISOString(), now, now + 10)).toBe('overdue')
    expect(followBucket(new Date(now + 5).toISOString(), now, now + 10)).toBe('today')
    expect(followBucket(new Date(now + 50).toISOString(), now, now + 10)).toBe('later')
  })
})

describe('who can do what', () => {
  it('lets agents claim from the pool and release their own; admins assign anyone', () => {
    expect(canSetOwner('agent', 'me', null, 'me')).toBe(true)
    expect(canSetOwner('agent', 'me', 'other', 'me')).toBe(false)
    expect(canSetOwner('agent', 'me', 'me', null)).toBe(true)
    expect(canSetOwner('agent', 'me', null, 'other')).toBe(false)
    expect(canSetOwner('admin', 'me', 'x', 'y')).toBe(true)
    expect(canSetOwner('viewer', 'me', null, 'me')).toBe(false)
    expect(canEditLead('agent', 'me', 'other')).toBe(false)
    expect(canEditLead('agent', 'me', null)).toBe(true)
  })
})

describe('import', () => {
  it('parses CSV with quotes, newlines and semicolons', () => {
    expect(parseCsvGrid('\uFEFFname;phone\n"Doe; John";"+1 555"\r\n\n"Multi\nline";2')).toEqual([
      ['name', 'phone'],
      ['Doe; John', '+1 555'],
      ['Multi\nline', '2'],
    ])
    expect(parseCsvGrid('a,b\n"say ""hi""",x')).toEqual([['a', 'b'], ['say "hi"', 'x']])
  })
  it('guesses Facebook export columns', () => {
    const headers = ['id', 'created_time', 'ad_name', 'form_name', 'What is your budget?', 'full_name', 'phone_number', 'email', 'company_name', 'is_organic', 'platform']
    expect(guessMapping(headers)).toEqual(['skip', 'skip', 'answer', 'answer', 'answer', 'name', 'phone', 'email', 'company', 'skip', 'skip'])
    expect(guessMapping(['First Name', 'Last Name', 'Mobile'])).toEqual(['first_name', 'last_name', 'phone'])
  })
  it('builds rows and flags rows without phone or email', () => {
    const headers = ['First Name', 'Last Name', 'Phone', 'Budget']
    const rows = buildRows(headers, [['Rahim', 'Uddin', 'p:+8801712345678', '5000'], ['No', 'Contact', '', 'x']], ['first_name', 'last_name', 'phone', 'answer'])
    expect(rows[0]).toEqual({ name: 'Rahim Uddin', phone: '+8801712345678', email: null, company: null, value: null, answers: { Budget: '5000' } })
    expect(rowProblem(rows[0])).toBeNull()
    expect(rowProblem(rows[1])).toBe('no_contact')
  })
})
