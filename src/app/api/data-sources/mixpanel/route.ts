import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { cleanMixpanelInput, sameMatching } from '@/lib/data-sources/core'
import { loadSource, mixpanelConfig } from '@/lib/data-sources/server'

// Settings → Data sources → Mixpanel. Admins only; the secret never leaves the server.
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const s = await loadSource(supabaseAdmin(), accountId, 'mixpanel')
    if (!s) return NextResponse.json({ mixpanel: null })
    return NextResponse.json({
      mixpanel: {
        enabled: s.enabled,
        config: mixpanelConfig(s),
        has_secret: !!s.secret_enc,
        sync_every_minutes: s.sync_every_minutes,
        last_sync_at: s.last_sync_at,
        next_sync_at: s.next_sync_at,
        events_cursor: s.events_cursor,
        last_error: s.last_error,
        last_stats: s.last_stats,
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const existing = await loadSource(db, accountId, 'mixpanel')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanMixpanelInput(body, !!existing?.secret_enc)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const prev = existing ? mixpanelConfig(existing) : null
    // A different project or matching rule starts matching and events again.
    const restart = !prev || !sameMatching(prev, clean.config)
    const row: Record<string, unknown> = {
      account_id: accountId,
      kind: 'mixpanel',
      enabled: clean.enabled,
      config: clean.config,
      sync_every_minutes: clean.sync_every_minutes,
      next_sync_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    if (clean.secret) row.secret_enc = encrypt(clean.secret)
    if (restart) {
      row.events_cursor = null
      row.last_error = null
      // App users start over too (another project's people).
      row.app_state = {}
    }
    const { data, error } = await db.from('data_sources').upsert(row, { onConflict: 'account_id,kind' }).select('id').single()
    if (error || !data) throw error ?? new Error('save failed')
    if (restart && existing) await db.from('lead_source_ids').delete().eq('source_id', data.id)
    return NextResponse.json({ ok: true, restarted: restart && !!existing })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    await db.from('data_sources').delete().eq('account_id', accountId).eq('kind', 'mixpanel')
    // Its app users and their events go with it.
    await db.from('app_users').delete().eq('account_id', accountId).eq('source', 'mixpanel')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
