import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { cleanWebhookPayload } from '@/lib/data-sources/core'
import { ingestWebhook, SOURCE_COLUMNS, type DataSourceRow } from '@/lib/data-sources/server'

// Other systems push app activity here:
//   POST /api/data-sources/ingest
//   Authorization: Bearer <token from Settings → Data sources>
//   { "lead": { "phone" | "email" | "app_user_id": "..." },
//     "events": [{ "name": "Meeting Completed", "time": "2026-12-28T10:00:00Z", "id": "optional-unique-id", "properties": {} }],
//     "profile": { "plan": "pro" } }
export async function POST(request: Request) {
  const ipLimit = checkRateLimit(`ingest-ip:${getClientIp(request)}`, { limit: 600, windowMs: 60_000 })
  if (!ipLimit.success) return rateLimitResponse(ipLimit)
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1]
  if (!token || token.length > 200) return NextResponse.json({ error: 'Missing token' }, { status: 401 })
  const db = supabaseAdmin()
  const { data } = await db
    .from('data_sources')
    .select(SOURCE_COLUMNS)
    .eq('kind', 'webhook')
    .eq('enabled', true)
    .eq('token_hash', createHash('sha256').update(token).digest('hex'))
    .maybeSingle()
  const source = data as DataSourceRow | null
  if (!source) return NextResponse.json({ error: 'Invalid token' }, { status: 401 })
  const limit = checkRateLimit(`ingest:${source.id}`, { limit: 300, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const raw = await request.text()
  if (raw.length > 256 * 1024) return NextResponse.json({ error: 'Body too large' }, { status: 413 })
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  const clean = cleanWebhookPayload(body)
  if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
  try {
    const res = await ingestWebhook(db, source, clean.payload)
    if (!res.lead_id) return NextResponse.json({ ok: true, matched: false }, { status: 202 })
    return NextResponse.json({ ok: true, matched: true, lead_id: res.lead_id, events: res.events })
  } catch (err) {
    console.error('[ingest] failed:', err)
    return NextResponse.json({ error: 'Could not store the activity' }, { status: 500 })
  }
}
