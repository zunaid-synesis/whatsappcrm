import { NextResponse, after } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanFieldInput } from '@/lib/data-sources/core'
import { loadFields, recomputeAccount, refreshProfilesSoon } from '@/lib/data-sources/server'

// Activity fields. GET: any member. POST: admins.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ fields: await loadFields(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const clean = cleanFieldInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const existing = await loadFields(db, accountId)
    if (existing.length >= 40) return NextResponse.json({ error: 'Up to 40 activity fields.' }, { status: 400 })
    const { data, error } = await db
      .from('activity_fields')
      .insert({ account_id: accountId, ...clean.field, position: existing.length })
      .select('id, label, kind, event_name, property, lookback_days, enabled')
      .single()
    if (error || !data) throw error ?? new Error('insert failed')
    // A new event name needs events read again from the start.
    if (clean.field.event_name && !existing.some((f) => f.event_name === clean.field.event_name)) {
      await db.from('data_sources').update({ events_cursor: null, next_sync_at: new Date().toISOString() }).eq('account_id', accountId).eq('kind', 'mixpanel')
    }
    if (clean.field.kind === 'profile_property') await refreshProfilesSoon(db, accountId)
    after(() => recomputeAccount(supabaseAdmin(), accountId).catch((e) => console.error('[fields] recompute failed', e)))
    return NextResponse.json({ field: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
