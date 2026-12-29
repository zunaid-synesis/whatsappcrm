import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { accountsTimeColumn, cleanDatabaseInput, rowToAppEvent, rowToAppUser } from '@/lib/app-users/core'
import { DatabaseSourceError, runReadQuery } from '@/lib/app-users/database'

// Try the database form: run each query for the last 30 days, 5 rows, and report the columns found.
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`app-db-test:${userId}`, { limit: 10, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const cfg = cleanDatabaseInput(body)
    if ('error' in cfg) return NextResponse.json({ ok: false, error: cfg.error })
    let url = typeof body?.url === 'string' && body.url.trim() ? body.url.trim() : null
    if (!url) {
      const { data } = await supabaseAdmin().from('data_sources').select('secret_enc').eq('account_id', accountId).eq('kind', 'database').maybeSingle()
      url = data?.secret_enc ? decrypt(data.secret_enc as string) : null
    }
    if (!url) return NextResponse.json({ ok: false, error: 'Enter the connection address.' })
    const conn = { engine: cfg.engine, url, ssl: cfg.ssl }
    const since = new Date(Date.now() - 30 * 86_400_000)
    try {
      const acc = await runReadQuery(conn, cfg.accounts_query, since, 5, accountsTimeColumn(cfg.accounts_query))
      const accounts = { columns: acc.columns, rows: acc.rows.length, usable: acc.rows.filter((r) => rowToAppUser(r)).length, time_column: accountsTimeColumn(cfg.accounts_query) }
      let events = null
      if (cfg.events_query) {
        const ev = await runReadQuery(conn, cfg.events_query, since, 5, 'occurred_at')
        events = { columns: ev.columns, rows: ev.rows.length, usable: ev.rows.filter((r) => rowToAppEvent(r)).length }
      }
      return NextResponse.json({ ok: true, accounts, events })
    } catch (err) {
      return NextResponse.json({ ok: false, error: err instanceof DatabaseSourceError ? err.message : 'Could not reach the database.' })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
