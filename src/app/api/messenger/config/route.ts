import { NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  getMessengerPage,
  MessengerApiError,
  subscribeMessengerPage,
} from '@/lib/messenger/api'

// Settings → Messenger. Admin-only. The table is server-only (migration
// 076), so every read/write goes through the service role after the role
// check, always scoped to the caller's account.

function webhookUrl(): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '')
  return `${base}/api/messenger/webhook`
}

function safeDecrypt(value: string | null): string | null {
  if (!value) return null
  try {
    return decrypt(value)
  } catch {
    return null
  }
}

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const { data, error } = await supabaseAdmin()
      .from('messenger_config')
      .select('page_id, page_name, verify_token, status, connected_at')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) throw error
    return NextResponse.json({
      connected: !!data && data.status === 'connected',
      page_id: data?.page_id ?? null,
      page_name: data?.page_name ?? null,
      connected_at: data?.connected_at ?? null,
      verify_token: safeDecrypt(data?.verify_token ?? null),
      webhook_url: webhookUrl(),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`messenger-config:${userId}`, RATE_LIMITS.send)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as {
      page_access_token?: unknown
    }
    const token =
      typeof body.page_access_token === 'string' ? body.page_access_token.trim() : ''
    if (!token) {
      return NextResponse.json({ error: 'Page access token is required' }, { status: 400 })
    }

    // 1. The token must belong to a Page.
    let page: { id: string; name: string | null }
    try {
      page = await getMessengerPage(token)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return NextResponse.json(
        {
          error: `Facebook rejected this token: ${msg}. Use a Page access token (not a user token) generated for your Page in the Meta app's Messenger settings.`,
        },
        { status: 400 },
      )
    }

    const db = supabaseAdmin()

    // 2. A Page can feed only one account.
    const { data: claimed } = await db
      .from('messenger_config')
      .select('account_id')
      .eq('page_id', page.id)
      .maybeSingle()
    if (claimed && claimed.account_id !== accountId) {
      return NextResponse.json(
        { error: 'This Facebook Page is already connected to another workspace' },
        { status: 409 },
      )
    }

    // 3. Subscribe the Page to the app's webhook so messages arrive.
    try {
      await subscribeMessengerPage(page.id, token)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const hint =
        err instanceof MessengerApiError && (err.code === 200 || err.code === 10)
          ? ' The token needs the pages_messaging and pages_manage_metadata permissions.'
          : ''
      return NextResponse.json(
        { error: `Could not subscribe the Page to webhooks: ${msg}.${hint}` },
        { status: 400 },
      )
    }

    // Keep an existing verify token so the webhook set up in Meta keeps working.
    const { data: existing } = await db
      .from('messenger_config')
      .select('verify_token')
      .eq('account_id', accountId)
      .maybeSingle()
    const verifyToken =
      safeDecrypt(existing?.verify_token ?? null) ?? crypto.randomBytes(16).toString('hex')

    const now = new Date().toISOString()
    const { error: saveErr } = await db.from('messenger_config').upsert(
      {
        account_id: accountId,
        user_id: userId,
        page_id: page.id,
        page_name: page.name,
        page_access_token: encrypt(token),
        verify_token: encrypt(verifyToken),
        status: 'connected',
        connected_at: now,
        updated_at: now,
      },
      { onConflict: 'account_id' },
    )
    if (saveErr) throw saveErr

    return NextResponse.json({
      connected: true,
      page_id: page.id,
      page_name: page.name,
      connected_at: now,
      verify_token: verifyToken,
      webhook_url: webhookUrl(),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const { error } = await supabaseAdmin()
      .from('messenger_config')
      .delete()
      .eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ connected: false })
  } catch (err) {
    return toErrorResponse(err)
  }
}
