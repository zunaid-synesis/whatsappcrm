import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { cleanDatabaseInput, normalizeMixpanelApp, parseConnectionUrl } from '@/lib/app-users/core'
import { APP_SOURCE_COLUMNS, databaseConfig, type AppSourceRow } from '@/lib/app-users/server'

// Settings → Data sources → App users (admins). The database address never leaves the server.
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data } = await supabaseAdmin().from('data_sources').select(`${APP_SOURCE_COLUMNS}, last_sync_at, next_sync_at`).eq('account_id', accountId).in('kind', ['mixpanel', 'database'])
    const rows = (data ?? []) as (AppSourceRow & { last_sync_at: string | null; next_sync_at: string | null })[]
    const mp = rows.find((r) => r.kind === 'mixpanel')
    const dbRow = rows.find((r) => r.kind === 'database')
    return NextResponse.json({
      mixpanel: mp ? { connected: !!mp.secret_enc, enabled: mp.enabled, app: normalizeMixpanelApp(mp.app_config), last: mp.app_state?.last ?? null } : null,
      database: dbRow
        ? { enabled: dbRow.enabled, config: databaseConfig(dbRow), has_url: !!dbRow.secret_enc, sync_every_minutes: dbRow.sync_every_minutes, last: dbRow.app_state?.last ?? null, next_sync_at: dbRow.next_sync_at }
        : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// { mixpanel: {...what to pull} } or { database: {engine, ssl, url?, accounts_query, events_query, lookback_days, enabled, sync_every_minutes} }
export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (body?.mixpanel && typeof body.mixpanel === 'object') {
      const app = normalizeMixpanelApp(body.mixpanel as Record<string, unknown>)
      const { data: mp } = await db.from('data_sources').select('id, app_config').eq('account_id', accountId).eq('kind', 'mixpanel').maybeSingle()
      if (!mp) return NextResponse.json({ error: 'Connect Mixpanel first (Settings → Data sources → Mixpanel).' }, { status: 400 })
      const prev = normalizeMixpanelApp(mp.app_config as Record<string, unknown>)
      const patch: Record<string, unknown> = { app_config: app, next_sync_at: new Date().toISOString(), updated_at: new Date().toISOString() }
      // New events picked: read them back from the start.
      if (app.events.some((e) => !prev.events.includes(e))) patch.app_state = {}
      await db.from('data_sources').update(patch).eq('id', mp.id)
      return NextResponse.json({ ok: true })
    }
    if (body?.database && typeof body.database === 'object') {
      const d = body.database as Record<string, unknown>
      const cfg = cleanDatabaseInput(d)
      if ('error' in cfg) return NextResponse.json({ error: cfg.error }, { status: 400 })
      const { data: existing } = await db.from('data_sources').select('id, secret_enc, config').eq('account_id', accountId).eq('kind', 'database').maybeSingle()
      const url = typeof d.url === 'string' && d.url.trim() ? d.url.trim() : null
      if (url) {
        const parts = parseConnectionUrl(url, cfg.engine)
        if ('error' in parts) return NextResponse.json({ error: parts.error }, { status: 400 })
      } else if (!existing?.secret_enc) return NextResponse.json({ error: 'Enter the connection address.' }, { status: 400 })
      const every = Number(d.sync_every_minutes)
      const row: Record<string, unknown> = {
        account_id: accountId,
        kind: 'database',
        enabled: d.enabled !== false,
        config: cfg,
        sync_every_minutes: [15, 30, 60, 180, 360, 720, 1440].includes(every) ? every : 60,
        next_sync_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
      if (url) row.secret_enc = encrypt(url)
      // A different database or queries: read everything again.
      const prev = existing?.config as Record<string, unknown> | undefined
      if (url || !prev || prev.accounts_query !== cfg.accounts_query || prev.events_query !== cfg.events_query || prev.engine !== cfg.engine) row.app_state = {}
      const { error } = await db.from('data_sources').upsert(row, { onConflict: 'account_id,kind' })
      if (error) throw error
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// ?source=database: remove the connection and its app users. ?source=mixpanel: stop App users from Mixpanel and remove them.
export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const source = new URL(request.url).searchParams.get('source')
    const db = supabaseAdmin()
    if (source === 'database') await db.from('data_sources').delete().eq('account_id', accountId).eq('kind', 'database')
    else if (source === 'mixpanel') await db.from('data_sources').update({ app_config: {}, app_state: {} }).eq('account_id', accountId).eq('kind', 'mixpanel')
    else return NextResponse.json({ error: 'Invalid source' }, { status: 400 })
    await db.from('app_users').delete().eq('account_id', accountId).eq('source', source)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
