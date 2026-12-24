import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { revokeGoogle } from '@/lib/calendar/sync/providers'
import { loadSourceAccount } from '@/lib/leads/sources/run'

// Disconnect Google Sheets. Sheet sources are removed; their leads stay.
export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const acc = await loadSourceAccount(db, accountId, 'google')
    if (acc?.refresh_token_enc) {
      try {
        await revokeGoogle(decrypt(acc.refresh_token_enc))
      } catch {
        // Best effort.
      }
    }
    await db.from('lead_sources').delete().eq('account_id', accountId).eq('kind', 'google_sheet')
    await db.from('lead_source_accounts').delete().eq('account_id', accountId).eq('provider', 'google')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
