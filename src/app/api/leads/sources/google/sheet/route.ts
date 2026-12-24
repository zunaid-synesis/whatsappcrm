import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { guessMapping } from '@/lib/leads/import'
import { errorText, spreadsheetIdFrom } from '@/lib/leads/sources/core'
import { getSpreadsheet, readTab } from '@/lib/leads/sources/google'
import { googleAccessToken, loadSourceAccount } from '@/lib/leads/sources/run'

/**
 * Look inside a spreadsheet before connecting it (admins):
 * { spreadsheet } → title and tabs; with { tab } also the headers,
 * a few sample rows, the row count and a suggested column match.
 */
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const limited = checkRateLimit(`lead-sheet:${accountId}`, { limit: 30, windowMs: 60_000 })
    if (!limited.success) return rateLimitResponse(limited)
    const body = (await request.json().catch(() => ({}))) as { spreadsheet?: unknown; tab?: unknown }
    const id = typeof body.spreadsheet === 'string' ? spreadsheetIdFrom(body.spreadsheet) : null
    if (!id) return NextResponse.json({ error: 'Paste the spreadsheet link' }, { status: 400 })
    const db = supabaseAdmin()
    const acc = await loadSourceAccount(db, accountId, 'google')
    if (!acc) return NextResponse.json({ error: 'Connect Google first' }, { status: 400 })
    try {
      const token = await googleAccessToken(db, acc)
      const info = await getSpreadsheet(id, token)
      if (typeof body.tab !== 'string' || !info.tabs.includes(body.tab)) {
        return NextResponse.json({ spreadsheet: id, title: info.title, tabs: info.tabs })
      }
      const grid = await readTab(id, body.tab, token)
      const [headers = [], ...rows] = grid
      return NextResponse.json({
        spreadsheet: id,
        title: info.title,
        tabs: info.tabs,
        headers,
        sample: rows.slice(0, 3),
        rowCount: rows.filter((r) => r.some((c) => c.trim())).length,
        mapping: guessMapping(headers),
      })
    } catch (err) {
      return NextResponse.json({ error: errorText(err) }, { status: 400 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
