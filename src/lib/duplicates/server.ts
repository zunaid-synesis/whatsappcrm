/**
 * Finding duplicates against the database. Every entry point here is
 * "never throws": a failed check is logged and must never stop a lead,
 * contact or message from being saved.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { accountCountry } from '@/lib/phone/account-country'
import { emailKey, phoneKey, phoneLookupKeys, type CountryCode } from '@/lib/phone/normalize'
import { phoneVariants, normalizePhone } from '@/lib/whatsapp/phone-utils'
import {
  extractChatValues,
  findPairs,
  orderPair,
  pairSignature,
  stronger,
  type DupKind,
  type DupRecord,
  type PairFinding,
} from './core'

const COLS = 'id, phone, email, name'

function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, (c) => `\\${c}`)
}

function phoneKeysFor(phone: string | null, country: CountryCode | null): string[] {
  if (!phone) return []
  const d = normalizePhone(phone)
  if (d.length < 6) return []
  return [...new Set([...phoneVariants(d), ...phoneLookupKeys(phone, country)])]
}

function table(kind: DupKind) {
  return kind === 'contact' ? 'contacts' : 'leads'
}

/** Records of one kind sharing a phone (any spelling) or email with `r`. */
async function candidatesFor(db: SupabaseClient, accountId: string, kind: DupKind, r: DupRecord, country: CountryCode | null): Promise<DupRecord[]> {
  const out = new Map<string, DupRecord>()
  const keys = phoneKeysFor(r.phone, country)
  if (keys.length) {
    const q =
      kind === 'contact'
        ? db.from('contacts').select(COLS).eq('account_id', accountId).in('phone_normalized', keys)
        : db.from('leads').select(COLS).eq('account_id', accountId).in('phone', [...keys, ...keys.map((k) => `+${k}`)])
    const { data } = await q.limit(50)
    for (const c of (data ?? []) as DupRecord[]) out.set(c.id, c)
  }
  const em = emailKey(r.email)
  if (em) {
    const { data } = await db.from(table(kind)).select(COLS).eq('account_id', accountId).ilike('email', escapeLike(em)).limit(50)
    for (const c of (data ?? []) as DupRecord[]) out.set(c.id, c)
  }
  out.delete(r.id)
  return [...out.values()]
}

function pairColumns(kind: DupKind, a: string, b: string) {
  return kind === 'contact' ? { contact_a: a, contact_b: b, lead_a: null, lead_b: null } : { lead_a: a, lead_b: b, contact_a: null, contact_b: null }
}

/**
 * Save findings. A pair already merged is left alone; a pair marked "not a
 * duplicate" comes back only when its phone/email signature changed; an
 * open pair keeps the stronger reason. Returns how many are new or reopened.
 */
export async function saveFindings(db: SupabaseClient, accountId: string, kind: DupKind, findings: PairFinding[]): Promise<number> {
  let changed = 0
  const [aCol, bCol] = kind === 'contact' ? ['contact_a', 'contact_b'] : ['lead_a', 'lead_b']
  for (const f of findings) {
    const { data: existing } = await db
      .from('duplicate_suggestions')
      .select('id, status, signature, strength, confidence, reason')
      .eq('account_id', accountId)
      .eq('kind', kind)
      .eq(aCol, f.a)
      .eq(bCol, f.b)
      .maybeSingle()
    const now = new Date().toISOString()
    if (!existing) {
      const { error } = await db.from('duplicate_suggestions').insert({
        account_id: accountId,
        kind,
        ...pairColumns(kind, f.a, f.b),
        reason: f.reason,
        strength: f.strength,
        confidence: f.confidence,
        signature: f.signature,
        detail: f.detail,
      })
      // 23505: a parallel check stored the same pair first. Fine.
      if (!error) changed++
      else if ((error as { code?: string }).code !== '23505') console.error('[duplicates] insert failed:', error.message)
      continue
    }
    if (existing.status === 'merged') continue
    if (existing.status === 'not_duplicate') {
      if (existing.signature === f.signature) continue
      await db
        .from('duplicate_suggestions')
        .update({ status: 'open', reason: f.reason, strength: f.strength, confidence: f.confidence, signature: f.signature, detail: f.detail, ai_reason: null, ai_keep: null, decided_by: null, decided_at: null, updated_at: now })
        .eq('id', existing.id)
      changed++
      continue
    }
    const prev = { ...f, reason: existing.reason, strength: existing.strength, confidence: existing.confidence } as PairFinding
    const best = stronger(prev, f)
    if (best !== prev || existing.signature !== f.signature) {
      await db
        .from('duplicate_suggestions')
        .update({ reason: best.reason, strength: best.strength, confidence: best.confidence, signature: f.signature, detail: best.detail, updated_at: now })
        .eq('id', existing.id)
    }
  }
  return changed
}

async function loadRecord(db: SupabaseClient, accountId: string, kind: DupKind, id: string): Promise<(DupRecord & { contact_id?: string | null }) | null> {
  const { data } = await db
    .from(table(kind))
    .select(kind === 'lead' ? `${COLS}, contact_id` : COLS)
    .eq('account_id', accountId)
    .eq('id', id)
    .maybeSingle()
  return (data as unknown as (DupRecord & { contact_id?: string | null }) | null) ?? null
}

/** How many records of this kind carry the phone key (to spot a shared office line). */
function countPhone(target: DupRecord, candidates: DupRecord[], country: CountryCode | null) {
  return (key: string) => 1 + candidates.filter((c) => c.phone && phoneKey(c.phone, country) === key).length
}

/**
 * Check one contact or lead against the rest. For a lead, also connects
 * the contacts behind it: a lead whose phone belongs to one contact and
 * whose email belongs to another suggests those two contacts.
 */
export async function checkRecord(db: SupabaseClient, accountId: string, kind: DupKind, id: string): Promise<number> {
  try {
    const country = await accountCountry(db, accountId)
    const r = await loadRecord(db, accountId, kind, id)
    if (!r) return 0
    const candidates = await candidatesFor(db, accountId, kind, r, country)
    let n = await saveFindings(db, accountId, kind, findPairs(r, candidates, country, countPhone(r, candidates, country)))
    if (kind === 'lead') n += await linkContactsBehindLead(db, accountId, r, country)
    return n
  } catch (err) {
    console.error('[duplicates] check failed:', err instanceof Error ? err.message : err)
    return 0
  }
}

async function linkContactsBehindLead(db: SupabaseClient, accountId: string, lead: DupRecord, country: CountryCode | null): Promise<number> {
  const em = emailKey(lead.email)
  const keys = phoneKeysFor(lead.phone, country)
  if (!em || !keys.length) return 0
  const [{ data: byPhone }, { data: byEmail }] = await Promise.all([
    db.from('contacts').select(COLS).eq('account_id', accountId).in('phone_normalized', keys).limit(5),
    db.from('contacts').select(COLS).eq('account_id', accountId).ilike('email', escapeLike(em)).limit(5),
  ])
  const findings: PairFinding[] = []
  for (const p of (byPhone ?? []) as DupRecord[]) {
    for (const e of (byEmail ?? []) as DupRecord[]) {
      if (p.id === e.id) continue
      const [a, b] = orderPair(p.id, e.id)
      findings.push({ a, b, reason: 'lead_link', strength: 'possible', confidence: 70, signature: pairSignature(p, e, country), detail: { lead_id: lead.id, email: em } })
    }
  }
  return findings.length ? saveFindings(db, accountId, 'contact', findings) : 0
}

/** Check several records (after an import or a batch). */
export async function checkRecords(db: SupabaseClient, accountId: string, kind: DupKind, ids: string[]): Promise<number> {
  let n = 0
  for (const id of ids.slice(0, 500)) n += await checkRecord(db, accountId, kind, id)
  return n
}

export interface ChatHit {
  value: string
  type: 'phone' | 'email'
  otherKind: DupKind
  otherId: string
}

/**
 * Phones/emails a customer typed in a chat that belong to another record.
 * Code finds the values (they are in the message by construction); the
 * optional `judge` (AI) may only drop a value, never add one.
 */
export async function checkChatMessage(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; text: string | null | undefined },
  judge?: (text: string, values: string[]) => Promise<Set<string> | null>,
): Promise<number> {
  try {
    const text = String(args.text ?? '')
    if (!/[@\d০-৯]/.test(text)) return 0
    const country = await accountCountry(db, args.accountId)
    const found = extractChatValues(text, country)
    if (!found.phones.length && !found.emails.length) return 0
    const me = await loadRecord(db, args.accountId, 'contact', args.contactId)
    if (!me) return 0
    const meKey = me.phone ? phoneKey(me.phone, country) : ''
    const meEmail = emailKey(me.email)
    // Values that are already this contact's own need no check.
    let values = [
      ...found.phones.filter((p) => p.e164.slice(1) !== meKey).map((p) => ({ type: 'phone' as const, value: p.e164 })),
      ...found.emails.filter((e) => e !== meEmail).map((e) => ({ type: 'email' as const, value: e })),
    ]
    if (!values.length) return 0

    const { data: myLeads } = await db.from('leads').select('id').eq('account_id', args.accountId).eq('contact_id', args.contactId)
    const myLeadIds = new Set((myLeads ?? []).map((l) => l.id as string))
    const contactFindings = new Map<string, PairFinding>()
    const leadFindings = new Map<string, PairFinding>()
    const hits: { type: 'phone' | 'email'; value: string; contact?: DupRecord; lead?: DupRecord & { contact_id?: string | null } }[] = []

    for (const v of values) {
      const probe: DupRecord = { id: '-', phone: v.type === 'phone' ? v.value : null, email: v.type === 'email' ? v.value : null, name: null }
      const contacts = (await candidatesFor(db, args.accountId, 'contact', probe, country)).filter((c) => c.id !== args.contactId)
      for (const c of contacts) hits.push({ ...v, contact: c })
      const keys = phoneKeysFor(probe.phone, country)
      let lq = db.from('leads').select(`${COLS}, contact_id`).eq('account_id', args.accountId)
      lq = v.type === 'phone' ? lq.in('phone', [...keys, ...keys.map((k) => `+${k}`)]) : lq.ilike('email', escapeLike(v.value))
      const { data: leads } = await lq.limit(20)
      for (const l of (leads ?? []) as (DupRecord & { contact_id: string | null })[]) {
        if (myLeadIds.has(l.id) || l.contact_id === args.contactId) continue
        hits.push({ ...v, lead: l })
      }
    }
    if (!hits.length) return 0

    if (judge) {
      const keep = await judge(text, [...new Set(hits.map((h) => h.value))])
      if (keep) values = values.filter((v) => keep.has(v.value))
      const allowed = new Set(values.map((v) => v.value))
      for (let i = hits.length - 1; i >= 0; i--) if (!allowed.has(hits[i].value)) hits.splice(i, 1)
    }

    const reasonOf = (t: 'phone' | 'email') => (t === 'phone' ? 'chat_phone' : 'chat_email') as PairFinding['reason']
    for (const h of hits) {
      const otherContactId = h.contact?.id ?? h.lead?.contact_id ?? null
      if (otherContactId && otherContactId !== args.contactId) {
        const [a, b] = orderPair(args.contactId, otherContactId)
        const other = h.contact ?? { id: otherContactId, phone: h.lead?.phone ?? null, email: h.lead?.email ?? null, name: h.lead?.name ?? null }
        const f: PairFinding = { a, b, reason: reasonOf(h.type), strength: 'possible', confidence: 55, signature: pairSignature(me, other, country), detail: { value: h.value, type: h.type } }
        const prev = contactFindings.get(`${a}:${b}`)
        contactFindings.set(`${a}:${b}`, prev ? stronger(prev, f) : f)
      } else if (h.lead && myLeadIds.size) {
        // A lead with no contact: pair it with this chat's lead.
        for (const mine of myLeadIds) {
          const [a, b] = orderPair(mine, h.lead.id)
          const f: PairFinding = { a, b, reason: reasonOf(h.type), strength: 'possible', confidence: 55, signature: `${h.type}:${h.value}`, detail: { value: h.value, type: h.type } }
          leadFindings.set(`${a}:${b}`, f)
        }
      }
    }
    return (
      (await saveFindings(db, args.accountId, 'contact', [...contactFindings.values()])) +
      (await saveFindings(db, args.accountId, 'lead', [...leadFindings.values()]))
    )
  } catch (err) {
    console.error('[duplicates] chat check failed:', err instanceof Error ? err.message : err)
    return 0
  }
}

const PAGE = 1000

async function loadAll(db: SupabaseClient, accountId: string, kind: DupKind): Promise<DupRecord[]> {
  const all: DupRecord[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table(kind)).select(COLS).eq('account_id', accountId).order('id').range(from, from + PAGE - 1)
    if (error) throw error
    all.push(...((data ?? []) as DupRecord[]))
    if (!data || data.length < PAGE) break
  }
  return all
}

export interface ScanResult {
  kind: DupKind
  checked: number
  total: number
  found: number
  next: string | null
}

/**
 * One batch of "Scan for duplicates": compares up to `limit` records
 * (id after `cursor`) with every record of that kind, in memory.
 */
export async function scanBatch(db: SupabaseClient, accountId: string, kind: DupKind, cursor: string | null, limit = 200): Promise<ScanResult> {
  const country = await accountCountry(db, accountId)
  const all = await loadAll(db, accountId, kind)
  const byPhone = new Map<string, DupRecord[]>()
  const byEmail = new Map<string, DupRecord[]>()
  for (const r of all) {
    const p = r.phone ? phoneKey(r.phone, country) : ''
    if (p.length >= 8) byPhone.set(p, [...(byPhone.get(p) ?? []), r])
    const e = emailKey(r.email)
    if (e) byEmail.set(e, [...(byEmail.get(e) ?? []), r])
  }
  const start = cursor ? all.findIndex((r) => r.id > cursor) : 0
  const batch = start < 0 ? [] : all.slice(start, start + limit)
  const findings = new Map<string, PairFinding>()
  for (const r of batch) {
    const p = r.phone ? phoneKey(r.phone, country) : ''
    const e = emailKey(r.email)
    const cands = [...(p.length >= 8 ? byPhone.get(p) ?? [] : []), ...(e ? byEmail.get(e) ?? [] : [])]
    // Only pairs where this record is the smaller id: each pair once per scan.
    const later = cands.filter((c) => c.id > r.id)
    if (!later.length) continue
    for (const f of findPairs(r, later, country, (k) => byPhone.get(k)?.length ?? 1)) {
      const k = `${f.a}:${f.b}`
      const prev = findings.get(k)
      findings.set(k, prev ? stronger(prev, f) : f)
    }
  }
  const found = await saveFindings(db, accountId, kind, [...findings.values()])
  const last = batch[batch.length - 1]
  const done = !last || start + batch.length >= all.length
  return { kind, checked: start < 0 ? all.length : start + batch.length, total: all.length, found, next: done ? null : last.id }
}

/** Open suggestions count (for the sidebar badge). */
export async function openCount(db: SupabaseClient, accountId: string): Promise<number> {
  const { count } = await db
    .from('duplicate_suggestions')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('status', 'open')
  return count ?? 0
}
