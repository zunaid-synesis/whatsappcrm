import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { refreshTokens } from '@/lib/calendar/sync/providers'
import { notifyUserPush } from '@/lib/push/send'
import { hasMinRole, type AccountRole } from '@/lib/auth/roles'
import { cleanLeadInput, type Lead, type LeadStage } from '../core'
import { createLead, loadStages } from '../server'
import { buildRows, type ImportRow } from '../import'
import {
  SOURCE_COLUMNS,
  alertText,
  alignMapping,
  errorText,
  facebookLeadRow,
  sheetRowKey,
  type LeadSourceRow,
  type SheetMapping,
} from './core'
import { getLead, listFormLeads } from './facebook'
import { readTab } from './google'

/**
 * Lead sources at work: the Facebook webhook, the cron's sheet sync and
 * Facebook safety-net poll, and new-lead alerts.
 */

export interface SourceAccountRow {
  id: string
  account_id: string
  provider: 'facebook' | 'google'
  external_id: string | null
  external_name: string | null
  access_token_enc: string
  refresh_token_enc: string | null
  token_expires_at: string | null
  status: 'active' | 'error'
  last_error: string | null
  connected_by: string | null
}

export const SOURCE_ACCOUNT_COLUMNS =
  'id, account_id, provider, external_id, external_name, access_token_enc, refresh_token_enc, token_expires_at, status, last_error, connected_by'

export async function loadSourceAccount(db: SupabaseClient, accountId: string, provider: 'facebook' | 'google'): Promise<SourceAccountRow | null> {
  const { data } = await db.from('lead_source_accounts').select(SOURCE_ACCOUNT_COLUMNS).eq('account_id', accountId).eq('provider', provider).maybeSingle()
  return (data as SourceAccountRow | null) ?? null
}

async function markAccount(db: SupabaseClient, id: string, err: unknown | null): Promise<void> {
  await db
    .from('lead_source_accounts')
    .update({ status: err ? 'error' : 'active', last_error: err ? errorText(err) : null, updated_at: new Date().toISOString() })
    .eq('id', id)
}

/** A usable Google access token, refreshed when close to expiry. */
export async function googleAccessToken(db: SupabaseClient, acc: SourceAccountRow): Promise<string> {
  const exp = acc.token_expires_at ? Date.parse(acc.token_expires_at) : 0
  if (exp - Date.now() > 120_000) return decrypt(acc.access_token_enc)
  if (!acc.refresh_token_enc) throw new Error('Google sign-in expired: connect Google again')
  const t = await refreshTokens('google', decrypt(acc.refresh_token_enc))
  const patch: Record<string, unknown> = {
    access_token_enc: encrypt(t.accessToken),
    token_expires_at: new Date(t.expiresAt).toISOString(),
    updated_at: new Date().toISOString(),
  }
  if (t.refreshToken) patch.refresh_token_enc = encrypt(t.refreshToken)
  await db.from('lead_source_accounts').update(patch).eq('id', acc.id)
  return t.accessToken
}

/** Who a source acts as when it has to create a contact. */
async function actingUser(db: SupabaseClient, source: LeadSourceRow, acc: SourceAccountRow | null): Promise<string | null> {
  const { data: src } = await db.from('lead_sources').select('created_by').eq('id', source.id).maybeSingle()
  const candidate = (src?.created_by as string | null) ?? acc?.connected_by ?? null
  if (candidate) return candidate
  const { data: owner } = await db
    .from('profiles')
    .select('user_id')
    .eq('account_id', source.account_id)
    .eq('account_role', 'owner')
    .limit(1)
    .maybeSingle()
  return (owner?.user_id as string | null) ?? null
}

interface IngestContext {
  db: SupabaseClient
  source: LeadSourceRow
  actingUserId: string
  stages: LeadStage[]
  created: Lead[]
  merged: number
  invalid: number
}

/** One incoming lead through the source's rules. */
async function ingest(ctx: IngestContext, row: ImportRow, sourceRef: string | null, detail: string): Promise<void> {
  let clean = cleanLeadInput(row)
  // A free-text "budget" answer shouldn't lose the lead: keep it as a detail.
  if ('error' in clean && row.value) {
    clean = cleanLeadInput({ ...row, value: null, answers: { ...row.answers, Value: row.value } })
  }
  if ('error' in clean) {
    ctx.invalid++
    return
  }
  const r = await createLead(ctx.db, {
    accountId: ctx.source.account_id,
    userId: null,
    actingUserId: ctx.actingUserId,
    input: clean.lead,
    source: ctx.source.kind === 'facebook_form' ? 'facebook' : 'google_sheet',
    sourceDetail: detail,
    sourceRef,
    stageId: ctx.source.stage_id,
    ownerId: ctx.source.owner_id,
    onDuplicate: 'merge',
    stages: ctx.stages,
    sourceId: ctx.source.id,
  })
  if (r.status === 'created') ctx.created.push(r.lead)
  if (r.status === 'merged') ctx.merged++
  const contactId = r.lead?.contact_id
  if (ctx.source.tag_id && contactId && (r.status === 'created' || r.status === 'merged')) {
    await ctx.db.from('contact_tags').upsert({ contact_id: contactId, tag_id: ctx.source.tag_id }, { onConflict: 'contact_id,tag_id', ignoreDuplicates: true })
  }
}

async function newContext(db: SupabaseClient, source: LeadSourceRow, acc: SourceAccountRow | null): Promise<IngestContext | null> {
  const actingUserId = await actingUser(db, source, acc)
  if (!actingUserId) return null
  return { db, source, actingUserId, stages: await loadStages(db, source.account_id), created: [], merged: 0, invalid: 0 }
}

async function finishSource(ctx: IngestContext, err: unknown | null): Promise<void> {
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { last_synced_at: now, last_error: err ? errorText(err) : null, updated_at: now }
  if (ctx.created.length || ctx.merged) patch.last_lead_at = now
  if (ctx.created.length) {
    const { data } = await ctx.db.from('lead_sources').select('imported_count').eq('id', ctx.source.id).maybeSingle()
    patch.imported_count = ((data?.imported_count as number | undefined) ?? 0) + ctx.created.length
  }
  await ctx.db.from('lead_sources').update(patch).eq('id', ctx.source.id)
  if (ctx.created.length) await notifyNewLeads(ctx.db, ctx.source, ctx.created)
}

// ---------------------------------------------------------------- Facebook

/** Webhook: one new Facebook lead. Never throws. */
export async function handleLeadgen(db: SupabaseClient, change: { pageId: string; leadgenId: string; formId: string | null }): Promise<void> {
  try {
    const { data: accs } = await db.from('lead_source_accounts').select(SOURCE_ACCOUNT_COLUMNS).eq('provider', 'facebook').eq('external_id', change.pageId)
    for (const acc of (accs ?? []) as SourceAccountRow[]) {
      let token: string
      try {
        token = decrypt(acc.access_token_enc)
      } catch {
        continue
      }
      let lead
      try {
        lead = await getLead(change.leadgenId, token)
      } catch (err) {
        await markAccount(db, acc.id, err)
        continue
      }
      const formId = lead.form_id || change.formId
      if (!formId) continue
      const source = await ensureFormSource(db, acc, formId, null)
      if (!source?.enabled) continue
      const ctx = await newContext(db, source, acc)
      if (!ctx) continue
      let failure: unknown = null
      try {
        await ingest(ctx, facebookLeadRow(lead), `fb:${lead.id}`, source.name)
      } catch (err) {
        failure = err
      }
      await finishSource(ctx, failure)
      if (acc.status === 'error') await markAccount(db, acc.id, null)
    }
  } catch (err) {
    console.warn('[leads] facebook webhook lead failed:', errorText(err))
  }
}

/**
 * The source row for a form. A form seen for the first time is added
 * switched on, so every form works without setup.
 */
export async function ensureFormSource(db: SupabaseClient, acc: SourceAccountRow, formId: string, formName: string | null): Promise<LeadSourceRow | null> {
  const { data: existing } = await db
    .from('lead_sources')
    .select(SOURCE_COLUMNS)
    .eq('account_id', acc.account_id)
    .eq('kind', 'facebook_form')
    .eq('external_id', formId)
    .eq('sheet_name', '')
    .maybeSingle()
  if (existing) return existing as LeadSourceRow
  const { data, error } = await db
    .from('lead_sources')
    .upsert(
      { account_id: acc.account_id, kind: 'facebook_form', name: (formName || `Facebook form ${formId}`).slice(0, 200), external_id: formId, sheet_name: '', created_by: acc.connected_by },
      { onConflict: 'account_id,kind,external_id,sheet_name', ignoreDuplicates: false },
    )
    .select(SOURCE_COLUMNS)
    .single()
  if (error) return null
  return data as LeadSourceRow
}

/** Import a form's leads since a time (backfill and the cron safety net). */
export async function pullFormLeads(db: SupabaseClient, source: LeadSourceRow, sinceMs: number): Promise<{ created: number; merged: number; invalid: number }> {
  const acc = await loadSourceAccount(db, source.account_id, 'facebook')
  if (!acc) throw new Error('Facebook is not connected')
  const ctx = await newContext(db, source, acc)
  if (!ctx) throw new Error('No workspace member to act as')
  let failure: unknown = null
  try {
    const leads = await listFormLeads(source.external_id, decrypt(acc.access_token_enc), sinceMs / 1000)
    // Oldest first, so the pool reads in arrival order.
    leads.sort((a, b) => Date.parse(a.created_time ?? '') - Date.parse(b.created_time ?? ''))
    for (const l of leads) await ingest(ctx, facebookLeadRow(l), `fb:${l.id}`, source.name)
  } catch (err) {
    failure = err
  }
  await finishSource(ctx, failure)
  if (failure) throw failure
  return { created: ctx.created.length, merged: ctx.merged, invalid: ctx.invalid }
}

// ------------------------------------------------------------ Google Sheet

/** Read the tab and add rows not seen before. */
export async function syncSheet(db: SupabaseClient, source: LeadSourceRow, maxNew = 300): Promise<{ created: number; merged: number; invalid: number }> {
  const acc = await loadSourceAccount(db, source.account_id, 'google')
  if (!acc) throw new Error('Google is not connected')
  const ctx = await newContext(db, source, acc)
  if (!ctx) throw new Error('No workspace member to act as')
  let failure: unknown = null
  try {
    const mapping = source.mapping as SheetMapping
    if (!mapping?.headers?.length) throw new Error('Columns are not matched yet')
    const grid = await readTab(source.external_id, source.sheet_name, await googleAccessToken(db, acc))
    const [headers = [], ...rows] = grid
    const { targets, idColumn } = alignMapping(mapping, headers)
    if (!targets.includes('phone') && !targets.includes('email')) throw new Error('The phone / email column is missing from the sheet')
    const built = buildRows(headers, rows, targets)
    // Keys already imported from this sheet.
    const seen = new Set<string>()
    for (let from = 0; ; from += 1000) {
      const { data } = await db
        .from('leads')
        .select('source_ref')
        .eq('account_id', source.account_id)
        .eq('source', 'google_sheet')
        .like('source_ref', `${source.id}:%`)
        .range(from, from + 999)
      for (const r of data ?? []) if (r.source_ref) seen.add(r.source_ref as string)
      if (!data || data.length < 1000) break
    }
    let handled = 0
    for (let i = 0; i < built.length && handled < maxNew; i++) {
      const key = sheetRowKey(source.id, built[i], idColumn != null ? (rows[i][idColumn] ?? null) : null)
      if (!key) {
        if (rows[i].some((c) => c.trim())) ctx.invalid++
        continue
      }
      if (seen.has(key)) continue
      seen.add(key)
      handled++
      await ingest(ctx, built[i], key, source.name)
    }
  } catch (err) {
    failure = err
  }
  await finishSource(ctx, failure)
  if (acc.status === 'error' && !failure) await markAccount(db, acc.id, null)
  if (failure) throw failure
  return { created: ctx.created.length, merged: ctx.merged, invalid: ctx.invalid }
}

// -------------------------------------------------------------------- cron

export const SHEET_EVERY_MS = 5 * 60_000
export const FACEBOOK_POLL_EVERY_MS = 15 * 60_000

/** The cron pass: sheets every 5 minutes, Facebook forms every 15. Never throws. */
export async function runLeadSourceSync(opts: { db?: SupabaseClient; budgetMs?: number } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const deadline = Date.now() + (opts.budgetMs ?? 15_000)
  let done = 0
  try {
    const now = Date.now()
    const { data } = await db
      .from('lead_sources')
      .select(SOURCE_COLUMNS)
      .eq('enabled', true)
      .or(`last_synced_at.is.null,last_synced_at.lt.${new Date(now - SHEET_EVERY_MS).toISOString()}`)
      .order('last_synced_at', { ascending: true, nullsFirst: true })
      .limit(20)
    for (const s of (data ?? []) as LeadSourceRow[]) {
      if (Date.now() > deadline) break
      try {
        if (s.kind === 'google_sheet') {
          await syncSheet(db, s, 150)
        } else {
          const last = s.last_synced_at ? Date.parse(s.last_synced_at) : 0
          if (now - last < FACEBOOK_POLL_EVERY_MS) continue
          // Overlap the last window: leads already imported are skipped by id.
          await pullFormLeads(db, s, Math.max(last - 60 * 60_000, now - 24 * 3600_000))
        }
        done++
      } catch (err) {
        console.warn('[leads] source sync failed:', s.id, errorText(err))
      }
    }
  } catch (err) {
    console.warn('[leads] source sync pass failed:', errorText(err))
  }
  return done
}

// ------------------------------------------------------------------ alerts

/**
 * Tell people about new leads, once per batch: the source's owner if it
 * assigns one, otherwise every agent and admin (the pool is theirs).
 */
export async function notifyNewLeads(db: SupabaseClient, source: LeadSourceRow, leads: Lead[]): Promise<void> {
  try {
    const text = alertText(leads)
    if (!text) return
    let userIds: string[]
    if (source.owner_id) {
      userIds = [source.owner_id]
    } else {
      const { data } = await db.from('profiles').select('user_id, account_role').eq('account_id', source.account_id)
      userIds = (data ?? [])
        .filter((p) => p.user_id && hasMinRole((p.account_role as AccountRole) ?? 'viewer', 'agent'))
        .map((p) => p.user_id as string)
    }
    if (!userIds.length) return
    const title = text.count === 1 ? `New lead: ${text.first}`.slice(0, 200) : `${text.count} new leads`
    const body = text.count === 1 ? source.name : `${source.name}: ${text.first} and ${text.count - 1} more`
    const leadId = text.count === 1 ? leads[0].id : null
    await db.from('notifications').insert(
      userIds.map((user_id) => ({
        account_id: source.account_id,
        user_id,
        type: 'lead_new',
        lead_id: leadId,
        contact_id: text.count === 1 ? leads[0].contact_id : null,
        title,
        body: body.slice(0, 500),
      })),
    )
    await Promise.all(
      userIds.map((userId) =>
        notifyUserPush({
          db,
          userId,
          kind: 'lead',
          payload: { title, body, url: leadId ? `/leads?lead=${leadId}` : '/leads?owner=none', tag: `lead-${source.id}` },
        }),
      ),
    )
  } catch (err) {
    console.warn('[leads] alert failed:', errorText(err))
  }
}
