import { timingSafeEqual } from 'node:crypto'
import { NextResponse, after } from 'next/server'
import { runDataSourceSync } from '@/lib/data-sources/server'

export const maxDuration = 60

/**
 * Sync due Mixpanel connections. Call every 15 minutes with the same
 * `x-cron-secret` (AUTOMATION_CRON_SECRET) as the other cron jobs. Each
 * connection syncs only as often as its own interval says.
 */
export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'cron not configured' }, { status: 503 })
  const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  const supplied = Buffer.from(request.headers.get('x-cron-secret') ?? bearer ?? '')
  const want = Buffer.from(expected)
  if (supplied.length !== want.length || !timingSafeEqual(supplied, want)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  // Answer at once (cron services time out after ~30 s) and sync in the background with most of the 60 s.
  after(async () => {
    await runDataSourceSync({ budgetMs: 45_000 }).catch((err) => console.error('[data-sources] cron sync failed:', err))
  })
  return NextResponse.json({ ok: true, started: true })
}
