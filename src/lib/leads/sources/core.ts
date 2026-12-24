import { createHash } from 'node:crypto'
import { buildRows, guessMapping, type ColumnTarget, type ImportRow } from '../import'

/**
 * Lead sources (Sprint 11): pure helpers for Facebook Lead Ads and
 * Google Sheet sync. No network or database code here.
 */

export type SourceKind = 'facebook_form' | 'google_sheet'

export interface LeadSourceRow {
  id: string
  account_id: string
  kind: SourceKind
  name: string
  external_id: string
  sheet_name: string
  enabled: boolean
  stage_id: string | null
  owner_id: string | null
  tag_id: string | null
  mapping: SheetMapping | Record<string, never>
  last_synced_at: string | null
  last_lead_at: string | null
  last_error: string | null
  imported_count: number
  created_at: string
}

export const SOURCE_COLUMNS =
  'id, account_id, kind, name, external_id, sheet_name, enabled, stage_id, owner_id, tag_id, mapping, last_synced_at, last_lead_at, last_error, imported_count, created_at'

// ---------------------------------------------------------------- Facebook

export interface LeadgenChange {
  pageId: string
  leadgenId: string
  formId: string | null
  adId: string | null
}

/** The `leadgen` changes in a Page webhook body (other fields ignored). */
export function parseLeadgenChanges(body: unknown): LeadgenChange[] {
  const out: LeadgenChange[] = []
  const b = body as { object?: string; entry?: unknown[] }
  if (!b || b.object !== 'page' || !Array.isArray(b.entry)) return out
  for (const e of b.entry as { id?: unknown; changes?: unknown[] }[]) {
    if (!Array.isArray(e?.changes)) continue
    for (const c of e.changes as { field?: string; value?: Record<string, unknown> }[]) {
      if (c?.field !== 'leadgen' || !c.value) continue
      const v = c.value
      const leadgenId = idText(v.leadgen_id)
      const pageId = idText(v.page_id) ?? idText(e.id)
      if (!leadgenId || !pageId) continue
      out.push({ pageId, leadgenId, formId: idText(v.form_id), adId: idText(v.ad_id) })
    }
  }
  return out
}

function idText(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (typeof v === 'string' && /^\d{1,30}$/.test(v)) return v
  return null
}

export interface FacebookLeadData {
  id: string
  created_time?: string
  form_id?: string
  ad_name?: string
  campaign_name?: string
  field_data?: { name?: string; values?: unknown[] }[]
}

/** Readable question name: "what_is_your_budget?" → "What is your budget?" */
export function questionLabel(key: string): string {
  const s = key.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : key
}

/** A Facebook lead's answers as a lead row (same rules as file import). */
export function facebookLeadRow(lead: FacebookLeadData): ImportRow {
  const fields = (lead.field_data ?? []).filter((f) => typeof f?.name === 'string' && f.name)
  const keys = fields.map((f) => f.name as string)
  const values = fields.map((f) => (Array.isArray(f.values) ? f.values.map((v) => String(v ?? '')).join(', ') : ''))
  const mapping = guessMapping(keys)
  const row = buildRows(keys.map(questionLabel), [values], mapping)[0]
  // Facebook's own option values look like "under_$5,000": tidy them.
  for (const k of Object.keys(row.answers)) row.answers[k] = row.answers[k].replace(/_/g, ' ')
  if (lead.campaign_name) row.answers['Campaign'] = lead.campaign_name.slice(0, 200)
  if (lead.ad_name) row.answers['Ad'] = lead.ad_name.slice(0, 200)
  return row
}

// ------------------------------------------------------------ Google Sheet

export interface SheetMapping {
  headers: string[]
  targets: ColumnTarget[]
  /** Optional column holding a unique row id (e.g. a Facebook lead id). */
  idColumn?: number | null
}

/** Spreadsheet id from a pasted link, or the id itself. */
export function spreadsheetIdFrom(input: string): string | null {
  const s = input.trim()
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,100})/)
  if (m) return m[1]
  return /^[a-zA-Z0-9_-]{20,100}$/.test(s) ? s : null
}

/** A1 range covering a whole tab (quotes doubled per Sheets rules). */
export function sheetRange(sheetName: string, maxRows = 5001): string {
  return `'${sheetName.replace(/'/g, "''")}'!A1:ZZ${maxRows}`
}

export function cleanSheetMapping(raw: unknown): SheetMapping | null {
  const r = raw as Partial<SheetMapping> | null
  if (!r || !Array.isArray(r.headers) || !Array.isArray(r.targets) || r.headers.length !== r.targets.length) return null
  if (r.headers.length === 0 || r.headers.length > 200) return null
  const allowed = new Set<ColumnTarget>(['name', 'first_name', 'last_name', 'phone', 'email', 'company', 'value', 'answer', 'skip'])
  const targets = r.targets.map((t) => (allowed.has(t as ColumnTarget) ? (t as ColumnTarget) : 'skip'))
  if (!targets.includes('phone') && !targets.includes('email')) return null
  const headers = r.headers.map((h) => String(h ?? '').slice(0, 200))
  const idColumn = typeof r.idColumn === 'number' && r.idColumn >= 0 && r.idColumn < headers.length ? r.idColumn : null
  return { headers, targets, idColumn }
}

/**
 * Columns are matched by header name, so moving columns around in the
 * sheet keeps working. Returns the targets in the sheet's current order.
 */
export function alignMapping(mapping: SheetMapping, currentHeaders: string[]): { targets: ColumnTarget[]; idColumn: number | null } {
  const key = (h: string) => h.trim().toLowerCase()
  const byHeader = new Map<string, ColumnTarget>()
  mapping.headers.forEach((h, i) => byHeader.set(key(h), mapping.targets[i]))
  const idHeader = mapping.idColumn != null ? key(mapping.headers[mapping.idColumn] ?? '') : null
  const targets = currentHeaders.map((h) => byHeader.get(key(h)) ?? 'skip')
  const idColumn = idHeader ? currentHeaders.findIndex((h) => key(h) === idHeader) : -1
  return { targets, idColumn: idColumn >= 0 ? idColumn : null }
}

/**
 * The key remembered for an imported row. With an id column it's that
 * id; otherwise the person's phone / email, so edits to other cells or
 * re-sorting never import the same person twice.
 */
export function sheetRowKey(sourceId: string, row: ImportRow, idValue: string | null): string | null {
  const id = idValue?.trim()
  if (id) return `${sourceId}:id:${id.slice(0, 200)}`
  const phone = (row.phone ?? '').replace(/\D/g, '')
  const email = (row.email ?? '').trim().toLowerCase()
  if (phone.length < 6 && !email) return null
  const h = createHash('sha256').update(`${phone}|${email}`).digest('hex').slice(0, 32)
  return `${sourceId}:${h}`
}

// ------------------------------------------------------------------ alerts

/** One alert per batch: a single lead by name, otherwise a count. */
export function alertText(
  leads: { name: string | null; phone: string | null; email: string | null }[],
): { count: number; first: string } | null {
  if (leads.length === 0) return null
  const l = leads[0]
  return { count: leads.length, first: l.name || l.phone || l.email || '' }
}

/** Short, safe text for last_error. */
export function errorText(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err ?? 'Unknown error')
  return m.replace(/access_token=[^&\s]+/g, 'access_token=…').slice(0, 480)
}
