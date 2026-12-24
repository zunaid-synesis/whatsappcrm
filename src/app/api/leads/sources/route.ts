import { after, NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { providerCreds } from '@/lib/calendar/sync/providers'
import { SOURCE_COLUMNS, cleanSheetMapping, spreadsheetIdFrom, type LeadSourceRow } from '@/lib/leads/sources/core'
import { cleanRules } from '@/lib/leads/sources/rules'
import { loadSourceAccount, syncSheet } from '@/lib/leads/sources/run'

// Lead sources overview: connections, forms / sheets and their health, tags.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [fb, google, sources, tags, messenger] = await Promise.all([
      loadSourceAccount(db, accountId, 'facebook'),
      loadSourceAccount(db, accountId, 'google'),
      db.from('lead_sources').select(SOURCE_COLUMNS).eq('account_id', accountId).order('created_at'),
      db.from('tags').select('id, name, color').eq('account_id', accountId).order('name'),
      db.from('messenger_config').select('page_name, status').eq('account_id', accountId).maybeSingle(),
    ])
    const conn = (a: typeof fb) =>
      a ? { connected: true, name: a.external_name, status: a.status, last_error: a.last_error } : { connected: false, name: null, status: null, last_error: null }
    return NextResponse.json({
      facebook: { ...conn(fb), messengerPage: messenger.data?.status === 'connected' ? (messenger.data.page_name ?? 'Facebook Page') : null },
      google: { ...conn(google), configured: !!providerCreds('google') },
      sources: (sources.data ?? []) as LeadSourceRow[],
      tags: tags.data ?? [],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Add a Google Sheet tab as a source (admins). The first sync runs right away.
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const spreadsheetId = typeof body.spreadsheet === 'string' ? spreadsheetIdFrom(body.spreadsheet) : null
    const sheetName = typeof body.sheet_name === 'string' ? body.sheet_name.slice(0, 200) : ''
    const mapping = cleanSheetMapping(body.mapping)
    if (!spreadsheetId || !sheetName) return NextResponse.json({ error: 'Choose a spreadsheet and a tab' }, { status: 400 })
    if (!mapping) return NextResponse.json({ error: 'Match a Phone or Email column' }, { status: 400 })
    const db = supabaseAdmin()
    if (!(await loadSourceAccount(db, accountId, 'google'))) return NextResponse.json({ error: 'Connect Google first' }, { status: 400 })
    const checked = await cleanRules(db, accountId, { name: body.name, stage_id: body.stage_id ?? null, owner_id: body.owner_id ?? null, tag_id: body.tag_id ?? null })
    if ('error' in checked) return NextResponse.json({ error: checked.error }, { status: 400 })
    const { data, error } = await db
      .from('lead_sources')
      .insert({ account_id: accountId, kind: 'google_sheet', external_id: spreadsheetId, sheet_name: sheetName, mapping, created_by: userId, ...checked.rules })
      .select(SOURCE_COLUMNS)
      .single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'This tab is already connected' }, { status: 409 })
      throw error
    }
    after(() => syncSheet(db, data as LeadSourceRow).catch(() => undefined))
    return NextResponse.json({ source: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
