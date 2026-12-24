import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { errorText } from '@/lib/leads/sources/core'
import { FacebookLeadsError, getPage, listForms, subscribeLeadgen } from '@/lib/leads/sources/facebook'
import { SOURCE_ACCOUNT_COLUMNS, ensureFormSource, loadSourceAccount, type SourceAccountRow } from '@/lib/leads/sources/run'

/**
 * Connect Facebook Lead Ads (admins): with the Messenger Page's token
 * ({ use_messenger: true }) or a pasted Page access token ({ token }).
 * With neither, re-reads the connected Page's forms ("Refresh forms").
 * The Page is subscribed to lead webhooks and every form is added on.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limited = checkRateLimit(`lead-fb:${accountId}`, { limit: 10, windowMs: 60_000 })
    if (!limited.success) return rateLimitResponse(limited)
    const body = (await request.json().catch(() => ({}))) as { use_messenger?: unknown; token?: unknown }
    const db = supabaseAdmin()

    const { data: messenger } = await db.from('messenger_config').select('page_id, page_access_token, status').eq('account_id', accountId).maybeSingle()
    let token: string | null = null
    if (body.use_messenger === true) {
      if (!messenger || messenger.status !== 'connected') return NextResponse.json({ error: 'Messenger is not connected' }, { status: 400 })
      token = decrypt(messenger.page_access_token as string)
    } else if (typeof body.token === 'string' && body.token.trim()) {
      token = body.token.trim().slice(0, 1000)
    }

    let acc: SourceAccountRow | null
    if (token) {
      let page
      try {
        page = await getPage(token)
      } catch (err) {
        return NextResponse.json({ error: errorText(err) }, { status: 400 })
      }
      const { data, error } = await db
        .from('lead_source_accounts')
        .upsert(
          {
            account_id: accountId,
            provider: 'facebook',
            external_id: page.id,
            external_name: page.name,
            access_token_enc: encrypt(token),
            refresh_token_enc: null,
            token_expires_at: null,
            status: 'active',
            last_error: null,
            connected_by: userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'account_id,provider' },
        )
        .select(SOURCE_ACCOUNT_COLUMNS)
        .single()
      if (error) throw error
      acc = data as SourceAccountRow
    } else {
      acc = await loadSourceAccount(db, accountId, 'facebook')
      if (!acc) return NextResponse.json({ error: 'Paste a Page access token or use the Messenger Page' }, { status: 400 })
      token = decrypt(acc.access_token_enc)
    }

    // Forms first: this is where a missing leads_retrieval permission shows.
    let forms
    try {
      forms = await listForms(acc.external_id as string, token)
    } catch (err) {
      const msg =
        err instanceof FacebookLeadsError && (err.code === 200 || err.code === 10 || err.code === 190)
          ? 'This token cannot read lead forms. It needs the leads_retrieval, pages_manage_ads and pages_manage_metadata permissions, and the app needs Leads access on the Page (see the setup guide).'
          : errorText(err)
      await db.from('lead_source_accounts').update({ status: 'error', last_error: msg.slice(0, 480) }).eq('id', acc.id)
      return NextResponse.json({ error: msg }, { status: 400 })
    }
    let subscribed = true
    try {
      await subscribeLeadgen(acc.external_id as string, token, !!messenger && messenger.status === 'connected' && messenger.page_id === acc.external_id)
    } catch {
      // Leads still arrive through the 15-minute check; the UI says so.
      subscribed = false
    }
    let added = 0
    for (const f of forms) {
      const before = await db
        .from('lead_sources')
        .select('id, name')
        .eq('account_id', accountId)
        .eq('kind', 'facebook_form')
        .eq('external_id', f.id)
        .maybeSingle()
      if (before.data) {
        if (before.data.name !== f.name && /^Facebook form \d+$/.test(before.data.name as string)) {
          await db.from('lead_sources').update({ name: f.name.slice(0, 200) }).eq('id', before.data.id)
        }
        continue
      }
      if (await ensureFormSource(db, acc, f.id, f.name)) added++
    }
    await db.from('lead_source_accounts').update({ status: 'active', last_error: null }).eq('id', acc.id)
    return NextResponse.json({ page: acc.external_name, forms: forms.length, added, subscribed })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Disconnect Facebook Lead Ads. Forms are removed; their leads stay.
export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    await db.from('lead_sources').delete().eq('account_id', accountId).eq('kind', 'facebook_form')
    await db.from('lead_source_accounts').delete().eq('account_id', accountId).eq('provider', 'facebook')
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
