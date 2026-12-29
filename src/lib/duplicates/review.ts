/**
 * Loading duplicate pairs for review, deciding on them, and merging.
 * Permission rule: admins can merge anything; agents only records they
 * may edit (any contact; a lead only when unowned or theirs). Viewers
 * can look, not decide.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasMinRole, type AccountRole } from '@/lib/auth/roles'
import { canEditLead } from '@/lib/leads/access'
import { accountCountry } from '@/lib/phone/account-country'
import { samePhone } from '@/lib/phone/normalize'
import type { DupKind } from './core'

export interface ReviewSide {
  id: string
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  source: string | null
  stage_id: string | null
  stage: string | null
  owner_id: string | null
  owner: string | null
  deal_id: string | null
  deal: string | null
  contact_id: string | null
  last_activity_at: string | null
  created_at: string | null
  channels: string[]
  whatsapp_id: boolean
  messenger_id: boolean
  leads: number
  can_edit: boolean
}

export interface ReviewPair {
  id: string
  kind: DupKind
  reason: string
  strength: 'strong' | 'possible'
  confidence: number
  status: 'open' | 'merged' | 'not_duplicate'
  detail: Record<string, unknown>
  ai_reason: string | null
  ai_keep: string | null
  snoozed_until: string | null
  created_at: string
  a: ReviewSide
  b: ReviewSide
}

type Ctx = { accountId: string; userId: string; role: AccountRole }

const SUGGESTION_COLS = 'id, kind, contact_a, contact_b, lead_a, lead_b, reason, strength, confidence, status, detail, ai_reason, ai_keep, snoozed_until, created_at'

interface SuggestionRow {
  id: string
  kind: DupKind
  contact_a: string | null
  contact_b: string | null
  lead_a: string | null
  lead_b: string | null
  reason: string
  strength: 'strong' | 'possible'
  confidence: number
  status: ReviewPair['status']
  detail: Record<string, unknown> | null
  ai_reason: string | null
  ai_keep: string | null
  snoozed_until: string | null
  created_at: string
}

function idsOf(s: SuggestionRow): [string, string] {
  return s.kind === 'contact' ? [s.contact_a!, s.contact_b!] : [s.lead_a!, s.lead_b!]
}

async function loadSides(db: SupabaseClient, ctx: Ctx, kind: DupKind, ids: string[]): Promise<Map<string, ReviewSide>> {
  const out = new Map<string, ReviewSide>()
  if (!ids.length) return out
  const { data: people } = await db.from('profiles').select('user_id, full_name').eq('account_id', ctx.accountId)
  const personName = new Map((people ?? []).map((p) => [p.user_id as string, (p.full_name as string) || null]))
  const { data: stageRows } = await db.from('lead_stages').select('id, name').eq('account_id', ctx.accountId)
  const stageName = new Map((stageRows ?? []).map((s) => [s.id as string, s.name as string]))

  if (kind === 'contact') {
    const { data: rows } = await db
      .from('contacts')
      .select('id, name, phone, email, company, created_at, updated_at, wa_user_id, messenger_psid, referral_source')
      .eq('account_id', ctx.accountId)
      .in('id', ids)
    const [{ data: convs }, { data: leads }] = await Promise.all([
      db.from('conversations').select('contact_id, channel, last_message_at').eq('account_id', ctx.accountId).in('contact_id', ids),
      db.from('leads').select('id, contact_id, stage_id, owner_id, source, deal_id, last_activity_at').eq('account_id', ctx.accountId).in('contact_id', ids).order('last_activity_at', { ascending: false, nullsFirst: false }),
    ])
    for (const r of rows ?? []) {
      const id = r.id as string
      const myConvs = (convs ?? []).filter((c) => c.contact_id === id)
      const myLeads = (leads ?? []).filter((l) => l.contact_id === id)
      const lead = myLeads[0]
      const lastMsg = myConvs.map((c) => c.last_message_at as string | null).filter(Boolean).sort().pop() ?? null
      out.set(id, {
        id,
        name: r.name as string | null,
        phone: (r.phone as string) || null,
        email: r.email as string | null,
        company: r.company as string | null,
        source: (lead?.source as string | undefined) ?? (r.referral_source ? 'ad' : myConvs[0]?.channel ?? null),
        stage_id: (lead?.stage_id as string | undefined) ?? null,
        stage: lead ? stageName.get(lead.stage_id as string) ?? null : null,
        owner_id: (lead?.owner_id as string | undefined) ?? null,
        owner: lead?.owner_id ? personName.get(lead.owner_id as string) ?? null : null,
        deal_id: (lead?.deal_id as string | undefined) ?? null,
        deal: null,
        contact_id: id,
        last_activity_at: [lastMsg, (lead?.last_activity_at as string | undefined) ?? null, r.updated_at as string].filter(Boolean).sort().pop() ?? null,
        created_at: r.created_at as string,
        channels: [...new Set(myConvs.map((c) => (c.channel as string) || 'whatsapp'))],
        whatsapp_id: !!r.wa_user_id || myConvs.some((c) => c.channel === 'whatsapp'),
        messenger_id: !!r.messenger_psid,
        leads: myLeads.length,
        can_edit: hasMinRole(ctx.role, 'agent'),
      })
    }
    return out
  }

  const { data: rows } = await db
    .from('leads')
    .select('id, name, phone, email, company, source, source_detail, stage_id, owner_id, deal_id, contact_id, last_activity_at, created_at')
    .eq('account_id', ctx.accountId)
    .in('id', ids)
  const dealIds = (rows ?? []).map((r) => r.deal_id as string | null).filter((x): x is string => !!x)
  const { data: deals } = dealIds.length ? await db.from('deals').select('id, title').in('id', dealIds) : { data: [] }
  const dealTitle = new Map((deals ?? []).map((d) => [d.id as string, d.title as string]))
  for (const r of rows ?? []) {
    out.set(r.id as string, {
      id: r.id as string,
      name: r.name as string | null,
      phone: r.phone as string | null,
      email: r.email as string | null,
      company: r.company as string | null,
      source: [r.source, r.source_detail].filter(Boolean).join(' · ') || null,
      stage_id: r.stage_id as string | null,
      stage: stageName.get(r.stage_id as string) ?? null,
      owner_id: r.owner_id as string | null,
      owner: r.owner_id ? personName.get(r.owner_id as string) ?? null : null,
      deal_id: r.deal_id as string | null,
      deal: r.deal_id ? dealTitle.get(r.deal_id as string) ?? null : null,
      contact_id: r.contact_id as string | null,
      last_activity_at: r.last_activity_at as string | null,
      created_at: r.created_at as string,
      channels: [],
      whatsapp_id: false,
      messenger_id: false,
      leads: 0,
      can_edit: canEditLead(ctx.role, ctx.userId, r.owner_id as string | null),
    })
  }
  return out
}

async function toPairs(db: SupabaseClient, ctx: Ctx, rows: SuggestionRow[]): Promise<ReviewPair[]> {
  const contactIds = rows.filter((r) => r.kind === 'contact').flatMap(idsOf)
  const leadIds = rows.filter((r) => r.kind === 'lead').flatMap(idsOf)
  const [cs, ls] = await Promise.all([loadSides(db, ctx, 'contact', [...new Set(contactIds)]), loadSides(db, ctx, 'lead', [...new Set(leadIds)])])
  const pairs: ReviewPair[] = []
  for (const r of rows) {
    const [x, y] = idsOf(r)
    const sides = r.kind === 'contact' ? cs : ls
    const a = sides.get(x)
    const b = sides.get(y)
    if (!a || !b) continue
    pairs.push({ ...r, detail: r.detail ?? {}, a, b })
  }
  return pairs
}

export interface ListArgs {
  status?: ReviewPair['status']
  kind?: DupKind | null
  includeSnoozed?: boolean
  contactId?: string | null
  leadId?: string | null
  limit?: number
}

export async function listPairs(db: SupabaseClient, ctx: Ctx, args: ListArgs = {}): Promise<ReviewPair[]> {
  let q = db
    .from('duplicate_suggestions')
    .select(SUGGESTION_COLS)
    .eq('account_id', ctx.accountId)
    .eq('status', args.status ?? 'open')
  if (args.kind) q = q.eq('kind', args.kind)
  if (args.contactId) q = q.or(`contact_a.eq.${args.contactId},contact_b.eq.${args.contactId}`)
  if (args.leadId) q = q.or(`lead_a.eq.${args.leadId},lead_b.eq.${args.leadId}`)
  if (!args.includeSnoozed) q = q.or(`snoozed_until.is.null,snoozed_until.lt.${new Date().toISOString()}`)
  const { data, error } = await q
    .order('strength', { ascending: false })
    .order('confidence', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(Math.min(args.limit ?? 100, 200))
  if (error) throw error
  return toPairs(db, ctx, (data ?? []) as SuggestionRow[])
}

export async function getPair(db: SupabaseClient, ctx: Ctx, id: string): Promise<ReviewPair | null> {
  const { data } = await db.from('duplicate_suggestions').select(SUGGESTION_COLS).eq('account_id', ctx.accountId).eq('id', id).maybeSingle()
  if (!data) return null
  const [pair] = await toPairs(db, ctx, [data as SuggestionRow])
  return pair ?? null
}

/** May this person decide on (and merge) the pair? */
export function canDecide(ctx: Ctx, pair: Pick<ReviewPair, 'a' | 'b'>): boolean {
  if (hasMinRole(ctx.role, 'admin')) return true
  return hasMinRole(ctx.role, 'agent') && pair.a.can_edit && pair.b.can_edit
}

/** "Not a duplicate" (until a phone or email changes) or "Later" (hidden for a week). */
export async function decidePair(db: SupabaseClient, ctx: Ctx, id: string, action: 'not_duplicate' | 'later' | 'reopen'): Promise<void> {
  const now = new Date()
  const patch =
    action === 'not_duplicate'
      ? { status: 'not_duplicate', decided_by: ctx.userId, decided_at: now.toISOString(), snoozed_until: null }
      : action === 'later'
        ? { snoozed_until: new Date(now.getTime() + 7 * 86_400_000).toISOString() }
        : { status: 'open', decided_by: null, decided_at: null, snoozed_until: null }
  const { error } = await db.from('duplicate_suggestions').update({ ...patch, updated_at: now.toISOString() }).eq('id', id).eq('account_id', ctx.accountId)
  if (error) throw error
}

export type MergeErrorCode =
  | 'merge_same'
  | 'merge_not_found'
  | 'merge_two_whatsapp'
  | 'merge_two_messenger'
  | 'merge_whatsapp_phone'
  | 'merge_lead_contacts_differ'
  | 'merge_choose_stage'
  | 'merge_choose_owner'
  | 'merge_choose_deal'
  | 'merge_bad_choice'
  | 'merge_failed'

export class MergeError extends Error {
  constructor(public code: MergeErrorCode) {
    super(code)
  }
}

const KNOWN: MergeErrorCode[] = [
  'merge_same', 'merge_not_found', 'merge_two_whatsapp', 'merge_two_messenger', 'merge_whatsapp_phone',
  'merge_lead_contacts_differ', 'merge_choose_stage', 'merge_choose_owner', 'merge_choose_deal', 'merge_bad_choice',
]

export function mergeErrorCode(message: string | undefined): MergeErrorCode {
  return KNOWN.find((c) => (message ?? '').includes(c)) ?? 'merge_failed'
}

const TEXT_FIELDS = ['name', 'phone', 'email', 'company'] as const
const LEAD_CHOICES = ['stage_id', 'owner_id', 'deal_id'] as const

const TEXT_MAX: Record<(typeof TEXT_FIELDS)[number] | 'secondary_phone', number> = { name: 200, phone: 40, email: 320, company: 200, secondary_phone: 40 }

/** A value typed or copied on the merge screen, or null when it is not usable. */
function cleanText(f: keyof typeof TEXT_MAX, v: unknown): string | null | undefined {
  if (v === null || v === '') return null
  if (typeof v !== 'string') return undefined
  const s = v.trim().slice(0, TEXT_MAX[f])
  if (!s) return null
  if (f === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s.toLowerCase() : undefined
  if (f === 'phone' || f === 'secondary_phone') {
    const digits = s.replace(/\D/g, '').length
    return digits >= 6 && digits <= 15 && /^[+\d\s().-]+$/.test(s) ? s : undefined
  }
  return s
}

/**
 * Name, phone, email and company may be edited on the merge screen (copy a value from either
 * record, or type one); a value that is not a usable phone or email is dropped. Stage, owner and
 * deal must be one of the two records' own. Pure: tested directly.
 */
export function cleanChoices(kind: DupKind, keep: ReviewSide, remove: ReviewSide, raw: Record<string, unknown> | null | undefined): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  const body = raw ?? {}
  for (const f of [...TEXT_FIELDS, 'secondary_phone'] as const) {
    if (!(f in body)) continue
    const v = cleanText(f, body[f])
    if (v !== undefined) out[f] = v
  }
  void keep
  void remove
  if (kind === 'lead') {
    for (const f of LEAD_CHOICES) {
      if (!(f in body)) continue
      const v = body[f] === null || body[f] === '' ? null : String(body[f])
      if (v === keep[f] || v === remove[f]) out[f] = v
    }
  }
  return out
}

/** Merge a suggested pair. Never sends anything; one database transaction. */
export async function mergePair(
  db: SupabaseClient,
  ctx: Ctx,
  id: string,
  keepId: string,
  rawChoices: Record<string, unknown> | null,
): Promise<{ kept: string; removed: string; lead_pairs?: number }> {
  const pair = await getPair(db, ctx, id)
  if (!pair || pair.status !== 'open') throw new MergeError('merge_not_found')
  if (!canDecide(ctx, pair)) throw new Error('forbidden')
  const keep = pair.a.id === keepId ? pair.a : pair.b.id === keepId ? pair.b : null
  if (!keep) throw new MergeError('merge_bad_choice')
  const remove = keep === pair.a ? pair.b : pair.a
  const choices: Record<string, unknown> = cleanChoices(pair.kind, keep, remove, rawChoices)
  if (pair.kind === 'contact') {
    const country = await accountCountry(db, ctx.accountId)
    // Code vouches when the two numbers are one number in two formats.
    if (keep.phone && remove.phone && samePhone(keep.phone, remove.phone, country)) choices.same_whatsapp = true
  }
  const fn = pair.kind === 'contact' ? 'merge_contacts' : 'merge_leads'
  const { data, error } = await db.rpc(fn, {
    p_account_id: ctx.accountId,
    p_keep_id: keep.id,
    p_remove_id: remove.id,
    p_fields: choices,
    p_user_id: ctx.userId,
    p_suggestion_id: pair.id,
  })
  if (error) {
    const code = mergeErrorCode(error.message)
    if (code === 'merge_failed') console.error('[duplicates] merge failed:', error.message)
    throw new MergeError(code)
  }
  return data as { kept: string; removed: string; lead_pairs?: number }
}
