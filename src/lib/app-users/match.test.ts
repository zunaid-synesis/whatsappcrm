import { describe, expect, it } from 'vitest'
import { allowedMethods, nameKey, normalizeMatch } from './core'
import { findMatches, indexLeads, type MatchLeadRow, type MatchUserRow } from './match'

const lead = (id: string, o: Partial<MatchLeadRow>): MatchLeadRow => ({ id, name: null, phone: null, email: null, company: null, app_user_id: null, ...o })
const user = (id: string, o: Partial<MatchUserRow>): MatchUserRow => ({ id, external_id: `ext-${id}`, name: null, email: null, phone: null, lead_id: null, link_method: null, ...o })

describe('matching app users with leads', () => {
  it('normalizes names and settings', () => {
    expect(nameKey('  Ana  María LIMA ')).toBe('ana maria lima')
    expect(nameKey('Ana')).toBeNull()
    expect(normalizeMatch({ name: false, rules: [{ property: 'mobile', field: 'phone' }, { property: 'mobile', field: 'phone' }, { property: '', field: 'email' }, { property: 'x', field: 'bogus' }] })).toEqual({ app_id: true, phone: true, email: true, name: false, rules: [{ property: 'mobile', field: 'phone' }] })
    expect([...allowedMethods(normalizeMatch({ phone: false, rules: [{ property: 'm', field: 'phone' }] }))].sort()).toEqual(['app_id', 'email', 'manual', 'name', 'rule:m'])
  })
  it('links on a single matching lead, in order: id, phone, email, rules, name', () => {
    const leads = [
      lead('L1', { app_user_id: 'ext-u1' }),
      lead('L2', { phone: '01712-345678' }),
      lead('L3', { email: 'Bo@X.com', name: 'Bo Diddley' }),
      lead('L4', { name: 'Sam Lee' }),
      lead('L5', { name: 'Sam Lee' }),
      lead('L6', { name: 'Kim Park' }),
      lead('L7', { company: 'Acme Ltd' }),
    ]
    const users = [
      user('u1', { email: 'bo@x.com' }),
      user('u2', { phone: '+8801712345678' }),
      user('u3', { email: ' BO@x.COM ' }),
      user('u4', { name: 'sam lee' }),
      user('u5', { name: 'Kim  Park' }),
      user('u6', { name: 'Nobody Here' }),
      user('u7', { properties: { org: 'acme ltd' } }),
      user('u8', { email: 'bo@x.com', lead_id: 'L9' }),
    ]
    const cfg = normalizeMatch({ rules: [{ property: 'org', field: 'company' }] })
    const m = findMatches(users, indexLeads(leads, 'BD'), cfg, 'BD')
    expect(Object.fromEntries(m)).toEqual({
      u1: { lead: 'L1', method: 'app_id' },
      u2: { lead: 'L2', method: 'phone' },
      u3: { lead: 'L3', method: 'email' },
      u5: { lead: 'L6', method: 'name' },
      u7: { lead: 'L7', method: 'rule:org' },
    })
  })
  it('skips a name two app users share, and fields that are turned off', () => {
    const leads = [lead('L1', { name: 'Kim Park', email: 'k@x.com' })]
    const users = [user('a', { name: 'Kim Park' }), user('b', { name: 'kim park' }), user('c', { email: 'k@x.com' })]
    expect(findMatches(users, indexLeads(leads, 'BD'), normalizeMatch({}), 'BD').size).toBe(1)
    expect(findMatches(users, indexLeads(leads, 'BD'), normalizeMatch({ email: false }), 'BD').size).toBe(0)
  })
})
