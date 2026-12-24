import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { encrypt } from '@/lib/whatsapp/encryption'
import { deviceLabelFromUserAgent, isAllowedPushEndpoint, isPushKey } from '@/lib/push/endpoint'
import { getVapidConfig } from '@/lib/push/send'

/** One person can't register an unbounded number of devices. */
const MAX_DEVICES_PER_USER = 20

// The public VAPID key the browser needs to subscribe. Not a secret,
// served from here so it can change without a rebuild.
export async function GET() {
  try {
    await getCurrentAccount()
    const vapid = getVapidConfig()
    return NextResponse.json({ configured: !!vapid, publicKey: vapid?.publicKey ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Save (or refresh) this device's push subscription.
export async function POST(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const limit = checkRateLimit(`push-sub:${userId}`, { limit: 20, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    if (!getVapidConfig()) {
      return NextResponse.json({ error: 'Push notifications are not set up on the server yet.' }, { status: 503 })
    }

    const body = (await request.json().catch(() => null)) as {
      subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
    } | null
    const sub = body?.subscription
    const endpoint = sub?.endpoint
    const p256dh = sub?.keys?.p256dh
    const auth = sub?.keys?.auth
    if (!isAllowedPushEndpoint(endpoint)) {
      return NextResponse.json({ error: 'This browser’s push service is not supported.' }, { status: 400 })
    }
    if (!isPushKey(p256dh, 80, 120) || !isPushKey(auth, 16, 40)) {
      return NextResponse.json({ error: 'Invalid push subscription.' }, { status: 400 })
    }

    const db = supabaseAdmin()
    const userAgent = (request.headers.get('user-agent') ?? '').slice(0, 300) || null

    const { data: existing } = await db
      .from('push_subscriptions')
      .select('id')
      .eq('endpoint', endpoint)
      .maybeSingle()

    if (!existing) {
      const { count } = await db
        .from('push_subscriptions')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
      if ((count ?? 0) >= MAX_DEVICES_PER_USER) {
        return NextResponse.json(
          { error: `You already have ${MAX_DEVICES_PER_USER} devices. Remove one first.` },
          { status: 409 },
        )
      }
    }

    // An endpoint belongs to one browser profile. If someone else was
    // signed in on it before, it now belongs to the caller.
    const row = {
      user_id: userId,
      endpoint,
      p256dh: encrypt(p256dh),
      auth: encrypt(auth),
      user_agent: userAgent,
      device_label: deviceLabelFromUserAgent(userAgent),
      failure_count: 0,
    }
    const { error } = existing
      ? await db.from('push_subscriptions').update(row).eq('id', existing.id)
      : await db.from('push_subscriptions').insert(row)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Turn push off for this device.
export async function DELETE(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null
    if (typeof body?.endpoint !== 'string' || body.endpoint.length > 1000) {
      return NextResponse.json({ error: 'endpoint is required' }, { status: 400 })
    }
    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', body.endpoint)
      .eq('user_id', userId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
