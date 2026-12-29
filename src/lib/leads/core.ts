/**
 * Leads: pure rules (no database, no browser) shared by the API, the
 * importers and the UI. Easy to unit-test.
 */

export type StageKind = 'open' | 'won' | 'lost'
export type LeadSource = 'manual' | 'import' | 'facebook' | 'google_sheet' | 'api' | 'chat' | 'email' | 'app'

export const LEAD_SOURCES: LeadSource[] = ['manual', 'import', 'facebook', 'google_sheet', 'api', 'chat', 'email', 'app']

export interface LeadStage {
  id: string
  name: string
  color: string
  position: number
  kind: StageKind
}

export interface Lead {
  id: string
  contact_id: string | null
  stage_id: string
  owner_id: string | null
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  /** The lead's id in the app (CC10, for Mixpanel matching). */
  app_user_id?: string | null
  /** A second number, e.g. kept from a merged duplicate (migration 110). */
  secondary_phone?: string | null
  source: LeadSource
  source_detail: string | null
  answers: Record<string, string>
  value: number | null
  currency: string | null
  follow_up_at: string | null
  deal_id: string | null
  claimed_at: string | null
  stage_changed_at: string
  last_activity_at: string
  created_at: string
}

export const LEAD_COLUMNS =
  'id, contact_id, stage_id, owner_id, name, phone, secondary_phone, email, company, app_user_id, source, source_detail, answers, value, currency, follow_up_at, deal_id, claimed_at, stage_changed_at, last_activity_at, created_at'

/** Default stages for a new workspace (names are message keys). */
export const DEFAULT_STAGES: { key: string; color: string; kind: StageKind }[] = [
  { key: 'new', color: '#3b82f6', kind: 'open' },
  { key: 'contacted', color: '#8b5cf6', kind: 'open' },
  { key: 'interested', color: '#f97316', kind: 'open' },
  { key: 'qualified', color: '#22c55e', kind: 'won' },
  { key: 'notInterested', color: '#6b7280', kind: 'lost' },
]

export const STAGE_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#6b7280']
export const MAX_STAGES = 20

export interface StageInput {
  id?: string
  name: string
  color: string
  kind: StageKind
}

/**
 * Check the full ordered list of stages an admin saves. Needs at least
 * one open stage (where new leads start: the first open one).
 */
export function cleanStages(raw: unknown): { stages: StageInput[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'Add at least one stage.' }
  if (raw.length > MAX_STAGES) return { error: `At most ${MAX_STAGES} stages.` }
  const out: StageInput[] = []
  const names = new Set<string>()
  for (const r of raw as Record<string, unknown>[]) {
    const name = typeof r?.name === 'string' ? r.name.trim().slice(0, 60) : ''
    if (!name) return { error: 'Every stage needs a name.' }
    const key = name.toLowerCase()
    if (names.has(key)) return { error: `Two stages are called “${name}”.` }
    names.add(key)
    const color = typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color : STAGE_COLORS[out.length % STAGE_COLORS.length]
    const kind: StageKind = r.kind === 'won' || r.kind === 'lost' ? r.kind : 'open'
    const id = typeof r.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.id) ? r.id : undefined
    out.push({ id, name, color, kind })
  }
  if (!out.some((s) => s.kind === 'open')) return { error: 'Keep at least one open stage for new leads.' }
  return { stages: out }
}

/** Where new leads start: the first open stage. */
export function entryStage<T extends { kind: StageKind; position: number }>(stages: T[]): T | null {
  return [...stages].sort((a, b) => a.position - b.position).find((s) => s.kind === 'open') ?? null
}

export interface LeadInput {
  name: string | null
  phone: string | null
  email: string | null
  company: string | null
  value: number | null
  currency: string | null
  follow_up_at: string | null
  answers: Record<string, string>
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const str = (v: unknown, max: number): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) v = String(v)
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, max) : null
}

/** Keep digits and a leading +; null when too short to dial. */
export function cleanPhone(v: unknown): string | null {
  const s = str(v, 40)
  if (!s) return null
  const plus = s.startsWith('+') || s.startsWith('00')
  const digits = s.replace(/\D/g, '').replace(/^00/, '')
  if (digits.length < 6 || digits.length > 16) return null
  return plus ? `+${digits}` : digits
}

export function cleanEmail(v: unknown): string | null {
  const s = str(v, 320)
  return s && EMAIL.test(s) ? s.toLowerCase() : null
}

export function cleanAnswers(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 40)) {
    const key = str(k, 100)
    const text = str(val, 2000)
    if (key && text) out[key] = text
  }
  return out
}

/**
 * Clean a lead from a form, an import row or an API call. A lead needs
 * a phone or an email (otherwise nobody can contact it).
 */
export function cleanLeadInput(raw: unknown): { lead: LeadInput } | { error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const phone = cleanPhone(r.phone)
  const email = cleanEmail(r.email)
  if (!phone && !email) return { error: 'A lead needs a phone number or an email.' }
  let value: number | null = null
  if (r.value !== undefined && r.value !== null && r.value !== '') {
    const n = typeof r.value === 'number' ? r.value : Number(String(r.value).replace(/[^0-9.\-]/g, ''))
    if (!Number.isFinite(n) || n < 0 || n >= 1e10) return { error: 'The value must be a positive number.' }
    value = Math.round(n * 100) / 100
  }
  const currency = typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency) ? r.currency : null
  let follow: string | null = null
  if (typeof r.follow_up_at === 'string' && r.follow_up_at) {
    const t = Date.parse(r.follow_up_at)
    if (!Number.isFinite(t)) return { error: 'The follow-up date is not valid.' }
    follow = new Date(t).toISOString()
  }
  return {
    lead: {
      name: str(r.name, 200),
      phone,
      email,
      company: str(r.company, 200),
      value,
      currency,
      follow_up_at: follow,
      answers: cleanAnswers(r.answers),
    },
  }
}

/** Fill only the blanks of an existing lead with a newer submission. */
export function fillBlanks(existing: Partial<LeadInput>, incoming: LeadInput): Partial<LeadInput> {
  const patch: Partial<LeadInput> = {}
  for (const k of ['name', 'phone', 'email', 'company'] as const) {
    if (!existing[k] && incoming[k]) patch[k] = incoming[k]
  }
  const merged = { ...(existing.answers ?? {}) }
  let changed = false
  for (const [k, v] of Object.entries(incoming.answers)) {
    if (merged[k] !== v) {
      merged[k] = v
      changed = true
    }
  }
  if (changed) patch.answers = merged
  return patch
}

/** Follow-up buckets used by filters and badges. */
export function followBucket(followUpAt: string | null, now: number, dayEnd: number): 'none' | 'overdue' | 'today' | 'later' {
  if (!followUpAt) return 'none'
  const t = Date.parse(followUpAt)
  if (t < now) return 'overdue'
  if (t < dayEnd) return 'today'
  return 'later'
}

/** "Rahim Uddin" or the phone/email when there's no name. */
export function leadLabel(l: Pick<Lead, 'name' | 'phone' | 'email'>): string {
  return l.name || l.phone || l.email || '—'
}

// ------------------------------------------------------------------ settings

export interface LeadSettings {
  leads_from_chats: boolean
  lead_round_robin: boolean
  /** Who is in the rotation; empty = every owner, admin and agent. */
  lead_round_robin_members: string[]
}

/** Validate a settings PATCH. `memberIds` = the people allowed in the rotation. */
export function cleanLeadSettings(
  body: Record<string, unknown> | null,
  memberIds: Set<string>,
): { patch: Partial<LeadSettings> } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const patch: Partial<LeadSettings> = {}
  for (const key of ['leads_from_chats', 'lead_round_robin'] as const) {
    if (key in body) {
      if (typeof body[key] !== 'boolean') return { error: `${key} must be true or false.` }
      patch[key] = body[key] as boolean
    }
  }
  if ('lead_round_robin_members' in body) {
    const list = body.lead_round_robin_members
    if (!Array.isArray(list) || list.some((id) => typeof id !== 'string')) return { error: 'Pick team members from the list.' }
    const unique = [...new Set(list as string[])]
    if (unique.some((id) => !memberIds.has(id))) return { error: 'Unknown team member.' }
    patch.lead_round_robin_members = unique
  }
  return { patch }
}
