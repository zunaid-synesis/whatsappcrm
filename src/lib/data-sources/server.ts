// CC10: data sources at work — Mixpanel sync, the generic webhook and
// recomputing each lead's activity fields. Server-only.

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { accountCountry } from '@/lib/phone/account-country'
import { readPhone, phoneLookupKeys, emailKey, type CountryCode } from '@/lib/phone/normalize'
import {
  computeActivity,
  engageWhereAny,
  matchProperties,
  normalizeMixpanel,
  exportWindow,
  leadKeyMap,
  matchKey,
  matchValues,
  neededEvents,
  neededProfileProps,
  syncErrorText,
  type ActivityField,
  type AppEvent,
  type FieldValue,
  type MatchLead,
  type MixpanelConfig,
  type StoredEvent,
  type WebhookPayload,
} from './core'
import { engage, exportEvents, type MixpanelProfile } from './mixpanel'
import { APP_SOURCE_COLUMNS, syncAppUsers, type AppSourceRow } from '@/lib/app-users/server'

export interface DataSourceRow {
  id: string
  account_id: string
  kind: 'mixpanel' | 'webhook'
  enabled: boolean
  config: Partial<MixpanelConfig>
  secret_enc: string | null
  token_hash: string | null
  sync_every_minutes: number
  next_sync_at: string | null
  events_cursor: string | null
  last_sync_at: string | null
  last_error: string | null
  last_stats: Record<string, number> | null
}

export const SOURCE_COLUMNS =
  'id, account_id, kind, enabled, config, secret_enc, token_hash, sync_every_minutes, next_sync_at, events_cursor, last_sync_at, last_error, last_stats'
const FIELD_COLUMNS = 'id, label, kind, event_name, property, lookback_days, enabled'

/** Leads matched per Mixpanel lookup (each lookup is one API call). */
const MATCH_BATCH = 50
const MATCH_CALLS_PER_RUN = 2
const RECHECK_UNMATCHED_MS = 24 * 3600_000
const REFRESH_PROFILE_MS = 24 * 3600_000
const MAX_EVENTS_PER_RUN = 20_000

export function mixpanelConfig(row: Pick<DataSourceRow, 'config'>): MixpanelConfig {
  return normalizeMixpanel(row.config as Record<string, unknown>)
}

export async function loadSource(db: SupabaseClient, accountId: string, kind: 'mixpanel' | 'webhook'): Promise<DataSourceRow | null> {
  const { data } = await db.from('data_sources').select(SOURCE_COLUMNS).eq('account_id', accountId).eq('kind', kind).maybeSingle()
  return (data as DataSourceRow | null) ?? null
}

export async function loadFields(db: SupabaseClient, accountId: string): Promise<ActivityField[]> {
  const { data } = await db.from('activity_fields').select(FIELD_COLUMNS).eq('account_id', accountId).order('position').order('created_at')
  return (data ?? []) as ActivityField[]
}

async function loadMatchLeads(db: SupabaseClient, accountId: string): Promise<MatchLead[]> {
  const out: MatchLead[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db.from('leads').select('id, phone, email, app_user_id').eq('account_id', accountId).order('created_at').range(from, from + 999)
    if (error) throw error
    out.push(...((data ?? []) as MatchLead[]))
    if (!data || data.length < 1000) break
  }
  return out
}

interface SourceIdRow {
  lead_id: string
  external_id: string | null
  profile: Record<string, unknown>
  matched_at: string | null
  checked_at: string
}

async function loadSourceIds(db: SupabaseClient, sourceId: string): Promise<SourceIdRow[]> {
  const out: SourceIdRow[] = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db.from('lead_source_ids').select('lead_id, external_id, profile, matched_at, checked_at').eq('source_id', sourceId).range(from, from + 999)
    if (error) throw error
    out.push(...((data ?? []) as SourceIdRow[]))
    if (!data || data.length < 1000) break
  }
  return out
}

function pickProps(p: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (p[k] !== undefined) out[k] = p[k]
  return out
}

/**
 * Which Mixpanel profile, if any, is this lead. Rules are tried in order
 * (phone, then email): the first rule that finds exactly one profile wins.
 */
export function profileFor(lead: MatchLead, profiles: MixpanelProfile[], cfg: MixpanelConfig, country: CountryCode | null): MixpanelProfile | null {
  for (const rule of cfg.match) {
    const key = matchKey(rule.field, lead[rule.field], country)
    if (!key) continue
    const found = profiles.filter((p) => {
      const v = cfg.match_mode === 'profile_property' && rule.property ? p.properties[rule.property] : p.distinct_id
      return matchKey(rule.field, v, country) === key
    })
    if (found.length === 1) return found[0]
  }
  return null
}

/** Every spelling of every matched lead value, for a Mixpanel lookup. */
function leadValues(cfg: MixpanelConfig, lead: MatchLead, country: CountryCode | null): string[] {
  return cfg.match.flatMap((r) => matchValues(r.field, lead, country))
}

export interface SyncStats {
  checked: number
  matched: number
  events: number
  leads_updated: number
  complete: boolean
}

/** One Mixpanel sync: match new leads, refresh profiles, read new events, recompute fields. */
export async function syncMixpanel(
  db: SupabaseClient,
  source: DataSourceRow,
  opts: { now?: Date; fetcher?: typeof fetch } = {},
): Promise<SyncStats> {
  const now = opts.now ?? new Date()
  const cfg = mixpanelConfig(source)
  if (!source.secret_enc) throw new Error('No service account secret saved.')
  const secret = decrypt(source.secret_enc)
  const country = await accountCountry(db, source.account_id)
  const fields = await loadFields(db, source.account_id)
  const eventNames = neededEvents(fields)
  const props = neededProfileProps(fields, matchProperties(cfg))

  const leads = await loadMatchLeads(db, source.account_id)
  const byId = new Map(leads.map((l) => [l.id, l]))
  const ids = await loadSourceIds(db, source.id)
  const idRow = new Map(ids.map((r) => [r.lead_id, r]))
  const touched = new Set<string>()
  const stats: SyncStats = { checked: 0, matched: 0, events: 0, leads_updated: 0, complete: true }

  // 1. Find new (or long-unmatched) leads in Mixpanel.
  const due = leads.filter((l) => {
    if (!leadValues(cfg, l, country).length) return false
    const r = idRow.get(l.id)
    return !r || (!r.external_id && now.getTime() - Date.parse(r.checked_at) > RECHECK_UNMATCHED_MS)
  })
  for (let call = 0; call < MATCH_CALLS_PER_RUN && due.length; call++) {
    const batch = due.splice(0, MATCH_BATCH)
    const profiles =
      cfg.match_mode === 'profile_property'
        ? await engage(cfg, secret, {
            where: engageWhereAny(cfg.match.filter((r) => r.property).map((r) => ({
              property: r.property as string,
              values: [...new Set(batch.flatMap((l) => matchValues(r.field, l, country)))],
            }))),
            output_properties: props,
          }, opts.fetcher)
        : await engage(cfg, secret, { distinct_ids: [...new Set(batch.flatMap((l) => leadValues(cfg, l, country)))], output_properties: props }, opts.fetcher)
    const rows = batch.map((l) => {
      const p = profileFor(l, profiles, cfg, country)
      if (p) {
        stats.matched++
        touched.add(l.id)
      }
      return {
        lead_id: l.id,
        source_id: source.id,
        account_id: source.account_id,
        external_id: p?.distinct_id ?? null,
        profile: p ? pickProps(p.properties, props) : {},
        matched_at: p ? now.toISOString() : null,
        checked_at: now.toISOString(),
      }
    })
    stats.checked += batch.length
    const { error } = await db.from('lead_source_ids').upsert(rows, { onConflict: 'lead_id,source_id' })
    if (error) throw error
    for (const r of rows) idRow.set(r.lead_id, r)
  }

  // 2. Refresh profile values the fields show (once a day per lead).
  const profileFields = fields.some((f) => f.enabled && f.kind === 'profile_property')
  if (profileFields) {
    const stale = [...idRow.values()]
      .filter((r) => r.external_id && now.getTime() - Date.parse(r.checked_at) > REFRESH_PROFILE_MS)
      .slice(0, 200)
    if (stale.length) {
      const profiles = await engage(cfg, secret, { distinct_ids: stale.map((r) => r.external_id as string), output_properties: props }, opts.fetcher)
      const byDistinct = new Map(profiles.map((p) => [p.distinct_id, p]))
      for (const r of stale) {
        const p = byDistinct.get(r.external_id as string)
        const profile = p ? pickProps(p.properties, props) : r.profile
        await db.from('lead_source_ids').update({ profile, checked_at: now.toISOString() }).eq('lead_id', r.lead_id).eq('source_id', source.id)
        idRow.set(r.lead_id, { ...r, profile, checked_at: now.toISOString() })
        touched.add(r.lead_id)
      }
    }
  }

  // 3. Read new events (only the names the fields use) and tie them to leads.
  let cursor = source.events_cursor
  if (eventNames.length) {
    const byExternal = new Map<string, string>()
    for (const r of idRow.values()) if (r.external_id) byExternal.set(r.external_id, r.lead_id)
    const keyMaps = cfg.match_mode === 'distinct_id' ? cfg.match.map((r) => ({ field: r.field, map: leadKeyMap(r.field, leads, country) })) : []
    const byKey = (id: string): string | undefined => {
      for (const k of keyMaps) {
        const lead = k.map.get(matchKey(k.field, id, country) ?? '')
        if (lead) return lead
      }
      return undefined
    }
    const win = exportWindow(cursor, cfg.lookback_days, now)
    const found: { lead: string; e: AppEvent; distinct: string }[] = []
    const res = await exportEvents(cfg, secret, { from: win.from, to: win.to, events: eventNames }, (e) => {
      if (found.length >= MAX_EVENTS_PER_RUN) return
      for (const id of e.distinct_ids) {
        const lead = byExternal.get(id) ?? byKey(id)
        if (lead && byId.has(lead)) {
          found.push({ lead, e, distinct: id })
          return
        }
      }
    }, opts.fetcher)
    stats.complete = res.complete && found.length < MAX_EVENTS_PER_RUN
    // Leads found through their events (distinct_id mode) remember their id.
    const learned = new Map<string, string>()
    for (const f of found) if (!idRow.get(f.lead)?.external_id) learned.set(f.lead, f.distinct)
    if (learned.size) {
      const rows = [...learned].map(([lead_id, external_id]) => ({
        lead_id,
        source_id: source.id,
        account_id: source.account_id,
        external_id,
        profile: idRow.get(lead_id)?.profile ?? {},
        matched_at: now.toISOString(),
        checked_at: idRow.get(lead_id)?.checked_at ?? new Date(0).toISOString(),
      }))
      await db.from('lead_source_ids').upsert(rows, { onConflict: 'lead_id,source_id' })
      stats.matched += learned.size
    }
    for (let i = 0; i < found.length; i += 500) {
      const rows = found.slice(i, i + 500).map((f) => ({
        account_id: source.account_id,
        source_id: source.id,
        lead_id: f.lead,
        external_id: f.e.external_id,
        name: f.e.name,
        occurred_at: f.e.occurred_at,
        properties: f.e.properties,
      }))
      const { error } = await db.from('activity_events').upsert(rows, { onConflict: 'source_id,external_id', ignoreDuplicates: true })
      if (error) throw error
    }
    stats.events = found.length
    for (const f of found) touched.add(f.lead)
    if (stats.complete) cursor = win.next
  }

  // 4. Recompute: leads that changed, plus every matched lead (counts over
  //    "the last N days" change with time even without new events).
  for (const r of idRow.values()) if (r.external_id) touched.add(r.lead_id)
  stats.leads_updated = await recomputeLeads(db, source.account_id, [...touched], fields, now)

  await db
    .from('data_sources')
    .update({
      events_cursor: cursor,
      last_sync_at: now.toISOString(),
      next_sync_at: new Date(now.getTime() + (stats.complete ? source.sync_every_minutes * 60_000 : 5 * 60_000)).toISOString(),
      last_error: stats.complete ? null : 'Not all events were read in this sync; the next one continues.',
      last_stats: stats,
      updated_at: now.toISOString(),
    })
    .eq('id', source.id)
  return stats
}

/** Recompute and store the activity fields for these leads. Returns how many leads were written. */
export async function recomputeLeads(db: SupabaseClient, accountId: string, leadIds: string[], fields?: ActivityField[], now = new Date()): Promise<number> {
  const list = fields ?? (await loadFields(db, accountId))
  const active = list.filter((f) => f.enabled)
  if (!active.length || !leadIds.length) return 0
  const names = neededEvents(active)
  let written = 0
  for (let i = 0; i < leadIds.length; i += 100) {
    const chunk = leadIds.slice(i, i + 100)
    const [{ data: evs }, { data: profs }] = await Promise.all([
      names.length
        ? db.from('activity_events').select('lead_id, name, occurred_at, properties').eq('account_id', accountId).in('lead_id', chunk).in('name', names).limit(50_000)
        : Promise.resolve({ data: [] as { lead_id: string; name: string; occurred_at: string; properties: Record<string, unknown> }[] }),
      db.from('lead_source_ids').select('lead_id, profile').eq('account_id', accountId).in('lead_id', chunk),
    ])
    const events = new Map<string, StoredEvent[]>()
    for (const e of (evs ?? []) as { lead_id: string; name: string; occurred_at: string; properties: Record<string, unknown> }[]) {
      const arr = events.get(e.lead_id) ?? []
      arr.push(e)
      events.set(e.lead_id, arr)
    }
    const profiles = new Map<string, Record<string, unknown>>()
    for (const p of (profs ?? []) as { lead_id: string; profile: Record<string, unknown> }[]) {
      profiles.set(p.lead_id, { ...(profiles.get(p.lead_id) ?? {}), ...(p.profile ?? {}) })
    }
    const rows: (FieldValue & { lead_id: string; field_id: string; account_id: string; updated_at: string })[] = []
    for (const leadId of chunk) {
      const values = computeActivity(active, events.get(leadId) ?? [], profiles.get(leadId) ?? {}, now)
      for (const [fieldId, v] of values) rows.push({ lead_id: leadId, field_id: fieldId, account_id: accountId, ...v, updated_at: now.toISOString() })
    }
    if (rows.length) {
      const { error } = await db.from('lead_activity').upsert(rows, { onConflict: 'lead_id,field_id' })
      if (error) throw error
      written += chunk.length
    }
  }
  return written
}

/** After fields change: recompute every lead that has app data. */
export async function recomputeAccount(db: SupabaseClient, accountId: string): Promise<number> {
  const { data } = await db.from('lead_source_ids').select('lead_id').eq('account_id', accountId).limit(50_000)
  const { data: evLeads } = await db.from('activity_events').select('lead_id').eq('account_id', accountId).limit(50_000)
  const ids = [...new Set([...(data ?? []), ...(evLeads ?? [])].map((r) => r.lead_id as string))]
  return recomputeLeads(db, accountId, ids)
}

/** The cron step: sync every enabled Mixpanel or database connection that is due (and App users for each). */
export async function runDataSourceSync(opts: { db?: SupabaseClient; budgetMs?: number } = {}): Promise<number> {
  const db = opts.db ?? supabaseAdmin()
  const deadline = Date.now() + (opts.budgetMs ?? 20_000)
  let done = 0
  try {
    const nowIso = new Date().toISOString()
    const { data } = await db
      .from('data_sources')
      .select(SOURCE_COLUMNS)
      .in('kind', ['mixpanel', 'database'])
      .eq('enabled', true)
      .or(`next_sync_at.is.null,next_sync_at.lte.${nowIso}`)
      .order('next_sync_at', { ascending: true, nullsFirst: true })
      .limit(5)
    for (const s of (data ?? []) as DataSourceRow[]) {
      if (Date.now() > deadline) break
      // Claim it first so two cron runs don't sync the same connection.
      const { data: claimed } = await db
        .from('data_sources')
        .update({ next_sync_at: new Date(Date.now() + 10 * 60_000).toISOString() })
        .eq('id', s.id)
        .or(`next_sync_at.is.null,next_sync_at.lte.${nowIso}`)
        .select('id')
      if (!claimed?.length) continue
      // App users: every account in your app (Mixpanel profiles or your database).
      const appUsers = async () => {
        const { data: row } = await db.from('data_sources').select(APP_SOURCE_COLUMNS).eq('id', s.id).maybeSingle()
        if (row) await syncAppUsers(db, row as AppSourceRow, deadline).catch((err) => console.error('[app-users] sync failed:', err))
      }
      if ((s.kind as string) === 'database') {
        await appUsers()
        done++
        continue
      }
      try {
        await syncMixpanel(db, s)
        done++
        await appUsers()
      } catch (err) {
        await appUsers()
        await db
          .from('data_sources')
          .update({ last_error: syncErrorText(err), next_sync_at: new Date(Date.now() + s.sync_every_minutes * 60_000).toISOString(), updated_at: new Date().toISOString() })
          .eq('id', s.id)
      }
    }
  } catch (err) {
    console.error('[data-sources] sync run failed:', err)
  }
  return done
}

// ------------------------------------------------------------
// Generic webhook
// ------------------------------------------------------------

/** Find the lead a webhook is about: app user id, then phone, then email. */
async function findLead(db: SupabaseClient, accountId: string, who: WebhookPayload['lead'], country: CountryCode | null): Promise<string | null> {
  if (who.app_user_id) {
    const { data } = await db.from('leads').select('id').eq('account_id', accountId).eq('app_user_id', who.app_user_id).limit(2)
    if (data?.length === 1) return data[0].id as string
  }
  if (who.phone) {
    const keys = phoneLookupKeys(who.phone, country)
    const e164 = readPhone(who.phone, country).e164
    const variants = [...new Set([...keys, ...keys.map((k) => `+${k}`), ...(e164 ? [e164] : [])])]
    if (variants.length) {
      const { data } = await db.from('leads').select('id').eq('account_id', accountId).in('phone', variants).limit(2)
      if (data?.length === 1) return data[0].id as string
    }
  }
  const email = emailKey(who.email)
  if (email) {
    const { data } = await db.from('leads').select('id').eq('account_id', accountId).ilike('email', email).limit(2)
    if (data?.length === 1) return data[0].id as string
  }
  return null
}

/** Store what the webhook sent and recompute that lead. */
export async function ingestWebhook(db: SupabaseClient, source: DataSourceRow, payload: WebhookPayload): Promise<{ lead_id: string | null; events: number }> {
  const country = await accountCountry(db, source.account_id)
  const leadId = await findLead(db, source.account_id, payload.lead, country)
  if (!leadId) return { lead_id: null, events: 0 }
  const now = new Date().toISOString()
  if (Object.keys(payload.profile).length) {
    const { data: existing } = await db.from('lead_source_ids').select('profile').eq('lead_id', leadId).eq('source_id', source.id).maybeSingle()
    await db.from('lead_source_ids').upsert(
      {
        lead_id: leadId,
        source_id: source.id,
        account_id: source.account_id,
        external_id: payload.lead.app_user_id ?? payload.lead.email ?? payload.lead.phone,
        profile: { ...((existing?.profile as Record<string, unknown>) ?? {}), ...payload.profile },
        matched_at: now,
        checked_at: now,
      },
      { onConflict: 'lead_id,source_id' },
    )
  }
  if (payload.events.length) {
    const rows = payload.events.map((e) => ({
      account_id: source.account_id,
      source_id: source.id,
      lead_id: leadId,
      external_id: e.id,
      name: e.name,
      occurred_at: e.time,
      properties: e.properties,
    }))
    const { error } = await db.from('activity_events').upsert(rows, { onConflict: 'source_id,external_id', ignoreDuplicates: true })
    if (error) throw error
  }
  await recomputeLeads(db, source.account_id, [leadId])
  await db.from('data_sources').update({ last_sync_at: now, last_error: null, updated_at: now }).eq('id', source.id)
  return { lead_id: leadId, events: payload.events.length }
}

export interface LeadActivityItem {
  field_id: string
  label: string
  kind: ActivityField['kind']
  value: FieldValue | null
}

/** A lead's activity fields with their values, in the admin's order. */
export async function leadActivity(db: SupabaseClient, accountId: string, leadId: string): Promise<{ items: LeadActivityItem[]; updated_at: string | null }> {
  const fields = (await loadFields(db, accountId)).filter((f) => f.enabled)
  if (!fields.length) return { items: [], updated_at: null }
  const { data } = await db.from('lead_activity').select('field_id, value_bool, value_num, value_time, value_text, updated_at').eq('lead_id', leadId).eq('account_id', accountId)
  const byField = new Map((data ?? []).map((r) => [r.field_id as string, r]))
  let updated: string | null = null
  const items = fields.map((f) => {
    const r = byField.get(f.id)
    if (r && (!updated || (r.updated_at as string) > updated)) updated = r.updated_at as string
    return {
      field_id: f.id,
      label: f.label,
      kind: f.kind,
      value: r ? { value_bool: r.value_bool as boolean | null, value_num: r.value_num === null ? null : Number(r.value_num), value_time: r.value_time as string | null, value_text: r.value_text as string | null } : null,
    }
  })
  return { items, updated_at: updated }
}

/** New profile fields: fetch matched users' profiles again on the next sync, which starts now. */
export async function refreshProfilesSoon(db: SupabaseClient, accountId: string): Promise<void> {
  await db.from('lead_source_ids').update({ checked_at: new Date(0).toISOString() }).eq('account_id', accountId).not('external_id', 'is', null)
  await db.from('data_sources').update({ next_sync_at: new Date().toISOString() }).eq('account_id', accountId).eq('kind', 'mixpanel').eq('enabled', true)
}
