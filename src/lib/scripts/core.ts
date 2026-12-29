// CC5: call scripts — pure helpers.
import { LEAD_SOURCES, type LeadSource } from '@/lib/leads/core'

export interface CallScript {
  id: string
  name: string
  body: string
  stage_id: string | null
  source: LeadSource | null
  campaign: string | null
  enabled: boolean
  position: number
  updated_at: string
}

export const SCRIPT_COLUMNS = 'id, name, body, stage_id, source, campaign, enabled, position, updated_at'
export const MAX_SCRIPTS = 100

/** Placeholders an admin can use, with what fills them. */
export const SCRIPT_FIELDS = ['first_name', 'name', 'company', 'phone', 'email', 'stage', 'source_detail', 'agent_name', 'agent_first_name', 'workspace'] as const
export type ScriptField = (typeof SCRIPT_FIELDS)[number]
export type ScriptValues = Partial<Record<ScriptField, string | null>>

export interface ScriptLead {
  stage_id: string | null
  source: LeadSource | string
  source_detail: string | null
}

/** Scripts that fit this lead, most specific first (stage + source + campaign beats any one of them). */
export function scriptsFor<T extends Pick<CallScript, 'stage_id' | 'source' | 'campaign' | 'enabled' | 'position'>>(scripts: T[], lead: ScriptLead): T[] {
  const detail = (lead.source_detail ?? '').toLowerCase()
  const fits = (s: T) =>
    s.enabled &&
    (!s.stage_id || s.stage_id === lead.stage_id) &&
    (!s.source || s.source === lead.source) &&
    (!s.campaign || (detail !== '' && detail.includes(s.campaign.toLowerCase())))
  const score = (s: T) => (s.campaign ? 4 : 0) + (s.stage_id ? 2 : 0) + (s.source ? 1 : 0)
  return scripts.filter(fits).sort((a, b) => score(b) - score(a) || a.position - b.position)
}

export interface ScriptPart {
  text: string
  /** A placeholder that had no value and no fallback: shown so the agent notices. */
  missing?: ScriptField
  /** A filled-in placeholder (highlighted on screen). */
  filled?: boolean
}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*(?:\|([^}]*))?\}\}/g

/**
 * Fill {{field}} or {{field|fallback}}. Returns parts so the screen can
 * highlight what was filled in; nothing is ever treated as HTML.
 */
export function fillScript(body: string, values: ScriptValues): ScriptPart[] {
  const parts: ScriptPart[] = []
  let last = 0
  for (const m of body.matchAll(PLACEHOLDER)) {
    const [whole, key, fallback] = m
    const at = m.index ?? 0
    if (at > last) parts.push({ text: body.slice(last, at) })
    last = at + whole.length
    if (!(SCRIPT_FIELDS as readonly string[]).includes(key)) {
      parts.push({ text: whole })
      continue
    }
    const value = (values[key as ScriptField] ?? '').trim()
    if (value) parts.push({ text: value, filled: true })
    else if (fallback !== undefined) parts.push({ text: fallback.trim() })
    else parts.push({ text: `{{${key}}}`, missing: key as ScriptField })
  }
  if (last < body.length) parts.push({ text: body.slice(last) })
  return parts
}

export const firstName = (name: string | null | undefined): string => (name ?? '').trim().split(/\s+/)[0] ?? ''

type Input = Partial<Pick<CallScript, 'name' | 'body' | 'stage_id' | 'source' | 'campaign' | 'enabled' | 'position'>>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function cleanScriptInput(body: Record<string, unknown> | null, partial = false): { script: Input } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Invalid request.' }
  const out: Input = {}
  const has = (k: string) => !partial || k in body
  if (has('name')) {
    const n = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim() : ''
    if (!n || n.length > 80) return { error: 'Name: 1–80 characters.' }
    out.name = n
  }
  if (has('body')) {
    const b = typeof body.body === 'string' ? body.body.replace(/\r\n/g, '\n').trim() : ''
    if (!b || b.length > 10000) return { error: 'Script: 1–10,000 characters.' }
    out.body = b
  }
  if (has('stage_id')) {
    const v = body.stage_id
    if (v === null || v === undefined || v === '') out.stage_id = null
    else if (typeof v === 'string' && UUID.test(v)) out.stage_id = v
    else return { error: 'Invalid stage.' }
  }
  if (has('source')) {
    const v = body.source
    if (v === null || v === undefined || v === '') out.source = null
    else if (LEAD_SOURCES.includes(v as LeadSource)) out.source = v as LeadSource
    else return { error: 'Invalid source.' }
  }
  if (has('campaign')) {
    const c = typeof body.campaign === 'string' ? body.campaign.trim() : ''
    if (c.length > 200) return { error: 'Campaign: up to 200 characters.' }
    out.campaign = c || null
  }
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return { error: 'enabled must be true or false.' }
    out.enabled = body.enabled
  }
  if ('position' in body) {
    const p = Number(body.position)
    if (!Number.isInteger(p) || p < 0 || p > 10000) return { error: 'Invalid position.' }
    out.position = p
  }
  return { script: out }
}
