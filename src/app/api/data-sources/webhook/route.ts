import { createHash, randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadSource } from '@/lib/data-sources/server'

// The generic webhook for other data sources. GET: status. POST: make a new
// token (shown once; the old one stops working). DELETE: turn it off.
export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const s = await loadSource(supabaseAdmin(), accountId, 'webhook')
    return NextResponse.json({ webhook: s ? { enabled: s.enabled && !!s.token_hash, last_sync_at: s.last_sync_at } : null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST() {
  try {
    const { accountId } = await requireRole('admin')
    const token = `wds_${randomBytes(24).toString('base64url')}`
    const { error } = await supabaseAdmin()
      .from('data_sources')
      .upsert(
        { account_id: accountId, kind: 'webhook', enabled: true, token_hash: createHash('sha256').update(token).digest('hex'), updated_at: new Date().toISOString() },
        { onConflict: 'account_id,kind' },
      )
    if (error) throw error
    return NextResponse.json({ token })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    await supabaseAdmin().from('data_sources').update({ enabled: false, token_hash: null }).eq('account_id', accountId).eq('kind', 'webhook')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
