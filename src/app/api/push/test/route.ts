import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { deliverToSubscriptions, getVapidConfig } from '@/lib/push/send'

// Send a test notification to every device of the caller.
export async function POST() {
  try {
    const { userId } = await getCurrentAccount()
    const limit = checkRateLimit(`push-test:${userId}`, { limit: 5, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const vapid = getVapidConfig()
    if (!vapid) {
      return NextResponse.json({ error: 'Push notifications are not set up on the server yet.' }, { status: 503 })
    }
    const db = supabaseAdmin()
    const { data: subs, error } = await db
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth, failure_count')
      .eq('user_id', userId)
    if (error) throw error
    if (!subs?.length) {
      return NextResponse.json({ error: 'Turn notifications on for this device first.' }, { status: 400 })
    }
    const sent = await deliverToSubscriptions(
      db,
      subs,
      () => ({
        title: 'Test notification',
        body: 'Notifications are working on this device.',
        tag: 'push-test',
        url: '/settings?tab=notifications',
      }),
      { vapid },
    )
    return NextResponse.json({ sent, devices: subs.length })
  } catch (err) {
    return toErrorResponse(err)
  }
}
