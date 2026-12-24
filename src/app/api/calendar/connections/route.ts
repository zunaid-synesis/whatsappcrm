import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { siteOrigin } from '@/lib/calendar/notify'
import { cleanIcalUrl, parseIcalBusy } from '@/lib/calendar/sync/ical'
import { safeFetchText } from '@/lib/calendar/sync/safe-fetch'
import { providerCreds, revokeGoogle } from '@/lib/calendar/sync/providers'
import { CONNECTION_COLUMNS, syncConnectionBusy, type ConnectionRow } from '@/lib/calendar/sync'
import { calendlyWhoAmI, createCalendlyWebhook, deleteCalendlyWebhook, pullCalendly } from '@/lib/calendar/sync/calendly'

const PUBLIC_COLUMNS = 'id, provider, label, external_account, check_busy, write_events, status, last_error, last_synced_at, created_at'
const MAX_ICAL = 5

// My linked calendars, and which providers the workspace has set up.
export async function GET() {
  try {
    const { userId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin()
      .from('calendar_connections')
      .select(PUBLIC_COLUMNS)
      .eq('user_id', userId)
      .order('created_at')
    if (error) throw error
    return NextResponse.json({
      connections: data ?? [],
      available: { google: !!providerCreds('google'), microsoft: !!providerCreds('microsoft') },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Add an iCal link ({ provider: 'ical', url, label }) or Calendly ({ provider: 'calendly', token }).
export async function POST(request: Request) {
  try {
    const { userId } = await requireRole('agent')
    const limit = checkRateLimit(`cal-conn:${userId}`, { limit: 10, windowMs: 10 * 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const db = supabaseAdmin()

    if (body?.provider === 'ical') {
      const url = cleanIcalUrl(body.url)
      if (!url) return NextResponse.json({ error: 'Paste the calendar’s private iCal link (https:// or webcal://).' }, { status: 400 })
      const { count } = await db.from('calendar_connections').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('provider', 'ical')
      if ((count ?? 0) >= MAX_ICAL) return NextResponse.json({ error: `At most ${MAX_ICAL} iCal links.` }, { status: 409 })
      // Read it once now so a wrong link is caught straight away.
      try {
        parseIcalBusy(await safeFetchText(url), Date.now(), Date.now() + 86400_000)
      } catch (err) {
        return NextResponse.json({ error: `That link didn’t work: ${(err as Error).message}` }, { status: 400 })
      }
      const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : new URL(url).hostname
      const { data, error } = await db
        .from('calendar_connections')
        .insert({ user_id: userId, provider: 'ical', label, ical_url_enc: encrypt(url), write_events: false })
        .select(CONNECTION_COLUMNS)
        .single()
      if (error) throw error
      await syncConnectionBusy(db, data as ConnectionRow).catch(() => undefined)
      return NextResponse.json({ ok: true }, { status: 201 })
    }

    if (body?.provider === 'calendly') {
      const token = typeof body.token === 'string' ? body.token.trim() : ''
      if (token.length < 20 || token.length > 4000) return NextResponse.json({ error: 'Paste your Calendly personal access token.' }, { status: 400 })
      let who
      try {
        who = await calendlyWhoAmI(token)
      } catch (err) {
        return NextResponse.json({ error: (err as Error).message }, { status: 400 })
      }
      const { data: old } = await db.from('calendar_connections').select(CONNECTION_COLUMNS).eq('user_id', userId).eq('provider', 'calendly').maybeSingle()
      const row = {
        user_id: userId,
        provider: 'calendly',
        label: 'Calendly',
        external_account: who.email ?? who.name,
        access_token_enc: encrypt(token),
        calendly_user_uri: who.userUri,
        calendly_org_uri: who.orgUri,
        check_busy: false,
        write_events: false,
        status: 'active',
        last_error: null,
        updated_at: new Date().toISOString(),
      }
      const { data: saved, error } = old
        ? await db.from('calendar_connections').update(row).eq('id', old.id).select(CONNECTION_COLUMNS).single()
        : await db.from('calendar_connections').insert(row).select(CONNECTION_COLUMNS).single()
      if (error) throw error
      const conn = saved as ConnectionRow
      // Webhook where the plan allows; the cron pulls either way.
      if (!conn.webhook_id) {
        const hook = await createCalendlyWebhook(token, {
          url: `${siteOrigin(new URL(request.url).origin)}/api/calendar/calendly/${conn.id}`,
          userUri: who.userUri,
          orgUri: who.orgUri,
        }).catch(() => null)
        if (hook) await db.from('calendar_connections').update({ webhook_id: hook.id, webhook_key_enc: encrypt(hook.key) }).eq('id', conn.id)
      }
      await pullCalendly(db, conn).catch(() => undefined)
      return NextResponse.json({ ok: true }, { status: 201 })
    }

    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Switches: { id, check_busy?, write_events? }.
export async function PATCH(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { id?: unknown; check_busy?: unknown; write_events?: unknown } | null
    if (typeof body?.id !== 'string') return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof body.check_busy === 'boolean') patch.check_busy = body.check_busy
    if (typeof body.write_events === 'boolean') patch.write_events = body.write_events
    const { data, error } = await supabaseAdmin()
      .from('calendar_connections')
      .update(patch)
      .eq('id', body.id)
      .eq('user_id', userId)
      .select(PUBLIC_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ connection: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Disconnect: removes the tokens and cached busy times.
export async function DELETE(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const id = new URL(request.url).searchParams.get('id') ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: conn } = await db.from('calendar_connections').select(CONNECTION_COLUMNS).eq('id', id).eq('user_id', userId).maybeSingle()
    if (!conn) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const c = conn as ConnectionRow
    const plain = (v: string | null) => {
      try {
        return v ? decrypt(v) : null
      } catch {
        return null
      }
    }
    if (c.provider === 'google') {
      const t = plain(c.refresh_token_enc) ?? plain(c.access_token_enc)
      if (t) await revokeGoogle(t)
    }
    if (c.provider === 'calendly' && c.webhook_id) {
      const t = plain(c.access_token_enc)
      if (t) await deleteCalendlyWebhook(t, c.webhook_id)
    }
    const { error } = await db.from('calendar_connections').delete().eq('id', id)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
