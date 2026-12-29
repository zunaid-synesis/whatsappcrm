/** App users on the server: sync from Mixpanel and your database, link to leads, store events. */

import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { accountCountry } from '@/lib/phone/account-country'
import { exportWindow, normalizeMixpanel, syncErrorText, type AppEvent } from '@/lib/data-sources/core'
import { engagePage, exportEvents, MixpanelError } from '@/lib/data-sources/mixpanel'
import {
  MAX_ROWS,
  allowedMethods,
  normalizeMatch,
  accountsTimeColumn,
  mixpanelEventToApp,
  normalizeMixpanelApp,
  profileToAppUser,
  rowTime,
  rowToAppEvent,
  rowToAppUser,
  seenSinceWhere,
  type AppEventInput,
  type AppUserInput,
  type DatabaseConfig,
} from './core'
import { runReadQuery } from './database'
import { findMatches, indexLeads, type MatchLeadRow, type MatchUserRow } from './match'

export type AppSource = 'mixpanel' | 'database'

export interface AppSourceRow {
  id: string
  account_id: string
  kind: 'mixpanel' | 'database'
  enabled: boolean
  config: Record<string, unknown>
  secret_enc: string | null
  sync_every_minutes: number
  app_config: Record<string, unknown>
  app_state: Record<string, unknown>
}
export const APP_SOURCE_COLUMNS = 'id, account_id, kind, enabled, config, secret_enc, sync_every_minutes, app_config, app_state'

const FULL_SCAN_MS = 24 * 3600_000
const MAX_PAGES_PER_RUN = 8
const MAX_EVENTS_PER_RUN = 20_000
const KEEP_EVENTS_DAYS = 400

export interface LastSync {
  at: string
  users: number
  events: number
  linked: number
  complete: boolean
  error?: string | null
}

// ------------------------------------------------------------
// Storing
// ------------------------------------------------------------

/** Save app users (new or changed). Never touches the lead link. Returns external id → row id. */
export async function upsertAppUsers(db: SupabaseClient, accountId: string, source: AppSource, users: AppUserInput[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const unique = [...new Map(users.map((u) => [u.external_id, u])).values()]
  for (let i = 0; i < unique.length; i += 500) {
    const now = new Date().toISOString()
    const { data, error } = await db
      .from('app_users')
      .upsert(unique.slice(i, i + 500).map((u) => ({ account_id: accountId, source, ...u, updated_at: now })), { onConflict: 'account_id,source,external_id' })
      .select('id, external_id')
    if (error) throw error
    for (const r of data ?? []) ids.set(r.external_id as string, r.id as string)
  }
  return ids
}

async function idsFor(db: SupabaseClient, accountId: string, source: AppSource, externalIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const list = [...new Set(externalIds)]
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await db.from('app_users').select('id, external_id').eq('account_id', accountId).eq('source', source).in('external_id', list.slice(i, i + 200))
    if (error) throw error
    for (const r of data ?? []) out.set(r.external_id as string, r.id as string)
  }
  return out
}

/** Save events for app users the CRM already has; events of unknown users are skipped. */
export async function storeAppEvents(db: SupabaseClient, accountId: string, source: AppSource, events: AppEventInput[]): Promise<number> {
  if (!events.length) return 0
  const ids = await idsFor(db, accountId, source, events.map((e) => e.user_external_id))
  const rows = new Map<string, Record<string, unknown>>()
  for (const e of events) {
    const appUserId = ids.get(e.user_external_id)
    if (!appUserId) continue
    const { user_external_id: _u, ...rest } = e
    void _u
    rows.set(`${appUserId}|${e.external_id}`, { account_id: accountId, app_user_id: appUserId, ...rest })
  }
  const list = [...rows.values()]
  for (let i = 0; i < list.length; i += 500) {
    const { error } = await db.from('app_user_events').upsert(list.slice(i, i + 500), { onConflict: 'app_user_id,external_id' })
    if (error) throw error
  }
  return list.length
}

/**
 * Link app users to leads with the same app user id, phone or email (only
 * when exactly one lead matches). Checks unlinked users, oldest check first,
 * so leads added later get linked too.
 */
/**
 * Link app users to leads, checking every app user each time (rules in ./match). Links a changed setting no longer
 * allows are undone (except ones made by hand). Also fills the lead's app user id when it is empty.
 */
export async function linkAppUsers(db: SupabaseClient, accountId: string): Promise<number> {
  const [{ data: acc }, country] = await Promise.all([db.from('accounts').select('app_user_match').eq('id', accountId).maybeSingle(), accountCountry(db, accountId)])
  const cfg = normalizeMatch(acc?.app_user_match)
  const allowed = allowedMethods(cfg)

  const leads: MatchLeadRow[] = []
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await db.from('leads').select('id, name, phone, email, company, app_user_id').eq('account_id', accountId).order('id').range(from, from + 999)
    if (error) throw error
    leads.push(...((data ?? []) as MatchLeadRow[]))
    if (!data || data.length < 1000) break
  }
  const cols = `id, external_id, name, email, phone, lead_id, link_method${cfg.rules.length ? ', properties' : ''}`
  const users: MatchUserRow[] = []
  for (let from = 0; from < 300_000; from += 1000) {
    const { data, error } = await db.from('app_users').select(cols).eq('account_id', accountId).order('id').range(from, from + 999)
    if (error) throw error
    users.push(...((data ?? []) as unknown as MatchUserRow[]))
    if (!data || data.length < 1000) break
  }

  // Undo links a setting no longer allows.
  const undo = users.filter((u) => u.lead_id && !allowed.has(u.link_method ?? 'email'))
  for (let i = 0; i < undo.length; i += 200)
    await db.from('app_users').update({ lead_id: null, link_method: null }).in('id', undo.slice(i, i + 200).map((u) => u.id))
  for (const u of undo) u.lead_id = null

  const found = findMatches(users, indexLeads(leads, country), cfg, country)
  const byLead = new Map<string, { method: string; ids: string[] }[]>()
  for (const [uid, m] of found) {
    const list = byLead.get(m.lead) ?? []
    const g = list.find((x) => x.method === m.method)
    if (g) g.ids.push(uid)
    else list.push({ method: m.method, ids: [uid] })
    byLead.set(m.lead, list)
  }
  let linked = 0
  for (const [lead, groups] of byLead)
    for (const g of groups) {
      const { error } = await db.from('app_users').update({ lead_id: lead, link_method: g.method }).in('id', g.ids).is('lead_id', null)
      if (!error) linked += g.ids.length
    }

  // Leads with exactly one app user and no app user id yet get it (the lead's app activity uses it).
  const perLead = new Map<string, string[]>()
  for (const u of users) {
    const lead = u.lead_id ?? found.get(u.id)?.lead
    if (lead) perLead.set(lead, [...(perLead.get(lead) ?? []), u.external_id])
  }
  const leadById = new Map(leads.map((l) => [l.id, l]))
  for (const [lead, ext] of perLead)
    if (ext.length === 1 && leadById.get(lead) && !leadById.get(lead)!.app_user_id?.trim())
      await db.from('leads').update({ app_user_id: ext[0] }).eq('id', lead).eq('account_id', accountId).is('app_user_id', null)
  return linked
}

async function saveState(db: SupabaseClient, id: string, state: Record<string, unknown>, patch: Record<string, unknown> = {}) {
  await db.from('data_sources').update({ app_state: state, updated_at: new Date().toISOString(), ...patch }).eq('id', id)
}

async function pruneEvents(db: SupabaseClient, accountId: string) {
  await db.from('app_user_events').delete().eq('account_id', accountId).lt('occurred_at', new Date(Date.now() - KEEP_EVENTS_DAYS * 86_400_000).toISOString())
}

// ------------------------------------------------------------
// Mixpanel
// ------------------------------------------------------------

interface ScanState {
  page: number
  session_id: string | null
  where: string | null
  started_at: string
  full: boolean
}

/** One App users pass for a Mixpanel connection: profiles (all, or seen since last time), then the picked events. */
export async function syncMixpanelAppUsers(db: SupabaseClient, source: AppSourceRow, deadline: number): Promise<LastSync> {
  const app = normalizeMixpanelApp(source.app_config)
  const cfg = normalizeMixpanel(source.config)
  const state = { ...source.app_state } as Record<string, unknown>
  const result: LastSync = { at: new Date().toISOString(), users: 0, events: 0, linked: 0, complete: true, error: null }
  if (!app.enabled || !source.secret_enc) return result
  const secret = decrypt(source.secret_enc)
  try {
    // 1. Profiles.
    let scan = state.scan as ScanState | undefined
    if (!scan) {
      const fullAt = typeof state.profiles_full_at === 'string' ? Date.parse(state.profiles_full_at) : 0
      const seen = typeof state.seen_since === 'string' ? state.seen_since : null
      const full = !fullAt || Date.now() - fullAt > FULL_SCAN_MS || state.where_ok === false || !seen
      scan = { page: 0, session_id: null, where: full ? null : seenSinceWhere(new Date(Date.parse(seen as string) - 3600_000).toISOString()), started_at: new Date().toISOString(), full }
    }
    let pages = 0
    let finished = false
    while (pages < MAX_PAGES_PER_RUN && Date.now() < deadline) {
      let page
      try {
        page = await engagePage(cfg, secret, { where: scan.where ?? undefined, page: scan.page, session_id: scan.session_id })
      } catch (err) {
        if (err instanceof MixpanelError && err.status === 400) {
          // An old paging session, or a "where" this project can't use: start a full read next time.
          if (scan.where) state.where_ok = false
          scan = undefined
          break
        }
        throw err
      }
      pages++
      const users = page.profiles.map((p) => profileToAppUser(p, app))
      await upsertAppUsers(db, source.account_id, 'mixpanel', users)
      result.users += users.length
      if (page.profiles.length < page.page_size || !page.session_id) {
        finished = true
        break
      }
      scan = { ...scan, page: page.page + 1, session_id: page.session_id }
    }
    if (finished && scan) {
      if (scan.full) {
        state.profiles_full_at = scan.started_at
        if (state.where_ok === false) delete state.where_ok
      }
      state.seen_since = scan.started_at
      delete state.scan
      if (scan.full) await pruneEvents(db, source.account_id)
    } else if (scan) {
      state.scan = scan
      result.complete = false
    } else delete state.scan

    // 2. Events you picked.
    if (app.events.length && Date.now() < deadline) {
      const win = exportWindow(typeof state.events_cursor === 'string' ? state.events_cursor : null, app.lookback_days, new Date())
      const raw: AppEvent[] = []
      const read = await exportEvents(cfg, secret, { from: win.from, to: win.to, events: app.events }, (e) => {
        if (raw.length < MAX_EVENTS_PER_RUN) raw.push(e)
      })
      const known = await idsFor(db, source.account_id, 'mixpanel', raw.flatMap((e) => e.distinct_ids))
      const events: AppEventInput[] = []
      for (const e of raw) {
        const who = e.distinct_ids.find((d) => known.has(d))
        if (who) events.push(mixpanelEventToApp(e, who, app))
      }
      result.events = await storeAppEvents(db, source.account_id, 'mixpanel', events)
      if (read.complete && raw.length < MAX_EVENTS_PER_RUN) state.events_cursor = win.next
      else result.complete = false
    }

    // 3. Leads.
    result.linked = await linkAppUsers(db, source.account_id)
  } catch (err) {
    result.error = syncErrorText(err)
    result.complete = false
  }
  state.last = result
  await saveState(db, source.id, state)
  return result
}

// ------------------------------------------------------------
// Your database
// ------------------------------------------------------------

export function databaseConfig(row: Pick<AppSourceRow, 'config'>): DatabaseConfig {
  const c = row.config as Partial<DatabaseConfig>
  return {
    engine: c.engine === 'mysql' ? 'mysql' : 'postgres',
    ssl: c.ssl === 'verify' || c.ssl === 'off' ? c.ssl : 'require',
    accounts_query: typeof c.accounts_query === 'string' ? c.accounts_query : '',
    events_query: typeof c.events_query === 'string' ? c.events_query : '',
    lookback_days: typeof c.lookback_days === 'number' ? c.lookback_days : 30,
  }
}

/** One pass over your database: accounts changed since last time, then events since last time. */
export async function syncDatabaseAppUsers(db: SupabaseClient, source: AppSourceRow, deadline: number): Promise<LastSync> {
  const cfg = databaseConfig(source)
  const state = { ...source.app_state } as Record<string, unknown>
  const result: LastSync = { at: new Date().toISOString(), users: 0, events: 0, linked: 0, complete: true, error: null }
  try {
    if (!source.secret_enc || !cfg.accounts_query) throw new Error('The database connection is not finished.')
    const conn = { engine: cfg.engine, url: decrypt(source.secret_enc), ssl: cfg.ssl }

    const col = accountsTimeColumn(cfg.accounts_query)
    const since = col && typeof state.accounts_since === 'string' ? new Date(state.accounts_since) : new Date(0)
    const acc = await runReadQuery(conn, cfg.accounts_query, since, MAX_ROWS, col)
    const users = acc.rows.map(rowToAppUser).filter((u): u is AppUserInput => !!u)
    await upsertAppUsers(db, source.account_id, 'database', users)
    result.users = users.length
    if (col) {
      let max = typeof state.accounts_since === 'string' ? state.accounts_since : null
      for (const r of acc.rows) {
        const t = rowTime(r, [col])
        if (t && (!max || t > max)) max = t
      }
      if (max) state.accounts_since = max
    }
    if (acc.rows.length >= MAX_ROWS) result.complete = false

    if (cfg.events_query && Date.now() < deadline) {
      const evSince = typeof state.events_since === 'string' ? new Date(state.events_since) : new Date(Date.now() - cfg.lookback_days * 86_400_000)
      const ev = await runReadQuery(conn, cfg.events_query, evSince, MAX_ROWS, 'occurred_at')
      const events = ev.rows.map(rowToAppEvent).filter((e): e is AppEventInput => !!e)
      result.events = await storeAppEvents(db, source.account_id, 'database', events)
      let max = typeof state.events_since === 'string' ? state.events_since : null
      for (const e of events) if (!max || e.occurred_at > max) max = e.occurred_at
      if (max) state.events_since = max
      if (ev.rows.length >= MAX_ROWS) result.complete = false
    }
    await pruneEvents(db, source.account_id)
    result.linked = await linkAppUsers(db, source.account_id)
  } catch (err) {
    result.error = syncErrorText(err)
    result.complete = false
  }
  state.last = result
  // A full batch: come back in two minutes for the rest.
  const next = new Date(Date.now() + (result.complete || result.error ? source.sync_every_minutes : 2) * 60_000).toISOString()
  await saveState(db, source.id, state, { next_sync_at: next, last_sync_at: result.at, last_error: result.error ?? null })
  return result
}

/** Run whichever App users sync this connection has. */
export async function syncAppUsers(db: SupabaseClient, source: AppSourceRow, deadline: number): Promise<LastSync | null> {
  if (source.kind === 'database') return syncDatabaseAppUsers(db, source, deadline)
  if (normalizeMixpanelApp(source.app_config).enabled) return syncMixpanelAppUsers(db, source, deadline)
  return null
}
