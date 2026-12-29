/** Matching app users with leads. Pure (no database), server-side (phone parsing). */

import { emailKey, phoneKey, type CountryCode } from '@/lib/phone/normalize'
import { nameKey, type MatchConfig, type MatchLeadField } from './core'

export interface MatchLeadRow {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  app_user_id: string | null
}
export interface MatchUserRow {
  id: string
  external_id: string
  name: string | null
  email: string | null
  phone: string | null
  lead_id: string | null
  link_method: string | null
  properties?: Record<string, unknown> | null
}

export function fieldKey(field: MatchLeadField, v: unknown, country: CountryCode | null): string | null {
  if (v === null || v === undefined) return null
  const s = String(v).trim()
  if (!s) return null
  if (field === 'email') return emailKey(s)
  if (field === 'phone') {
    const k = phoneKey(s, country)
    return k && k.replace(/\D/g, '').length >= 6 ? k : null
  }
  if (field === 'name') return nameKey(s)
  if (field === 'company') return s.toLowerCase().replace(/\s+/g, ' ')
  return s
}

export type LeadIndex = Record<MatchLeadField, Map<string, Set<string>>>

export function indexLeads(leads: MatchLeadRow[], country: CountryCode | null): LeadIndex {
  const idx = { phone: new Map(), email: new Map(), name: new Map(), company: new Map(), app_user_id: new Map() } as LeadIndex
  for (const l of leads) {
    for (const f of ['phone', 'email', 'name', 'company', 'app_user_id'] as const) {
      const k = fieldKey(f, l[f], country)
      if (!k) continue
      if (!idx[f].has(k)) idx[f].set(k, new Set())
      idx[f].get(k)!.add(l.id)
    }
  }
  return idx
}

/**
 * The lead each app user belongs to, and how it was found. A field only counts when exactly one lead has
 * that value; a name also needs exactly one app user with it. Order: app user id, phone, email, your rules, name.
 */
export function findMatches(users: MatchUserRow[], idx: LeadIndex, cfg: MatchConfig, country: CountryCode | null): Map<string, { lead: string; method: string }> {
  const namesSeen = new Map<string, number>()
  if (cfg.name)
    for (const u of users) {
      const k = nameKey(u.name)
      if (k) namesSeen.set(k, (namesSeen.get(k) ?? 0) + 1)
    }
  const one = (f: MatchLeadField, v: unknown) => {
    const k = fieldKey(f, v, country)
    const s = k ? idx[f].get(k) : undefined
    return s && s.size === 1 ? [...s][0] : null
  }
  const out = new Map<string, { lead: string; method: string }>()
  for (const u of users) {
    if (u.lead_id) continue
    let hit: { lead: string; method: string } | null = null
    const tryIt = (lead: string | null, method: string) => {
      if (!hit && lead) hit = { lead, method }
    }
    if (cfg.app_id) tryIt(one('app_user_id', u.external_id), 'app_id')
    if (cfg.phone) tryIt(one('phone', u.phone), 'phone')
    if (cfg.email) tryIt(one('email', u.email), 'email')
    for (const r of cfg.rules) tryIt(one(r.field, u.properties?.[r.property]), `rule:${r.property}`)
    if (cfg.name) {
      const k = nameKey(u.name)
      if (k && namesSeen.get(k) === 1) tryIt(one('name', u.name), 'name')
    }
    if (hit) out.set(u.id, hit)
  }
  return out
}
