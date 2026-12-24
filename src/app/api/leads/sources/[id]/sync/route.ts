import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { SOURCE_COLUMNS, errorText } from '@/lib/leads/sources/core'
import { loadSource } from '@/lib/leads/sources/rules'
import { pullFormLeads, syncSheet } from '@/lib/leads/sources/run'

export const maxDuration = 60

// "Sync now" for a sheet; "Import recent leads" (up to 90 days) for a Facebook form.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const limited = checkRateLimit(`lead-source-sync:${accountId}`, { limit: 10, windowMs: 60_000 })
    if (!limited.success) return rateLimitResponse(limited)
    const { id } = await params
    const db = supabaseAdmin()
    const source = await loadSource(db, accountId, id, SOURCE_COLUMNS)
    if (!source) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as { days?: unknown }
    try {
      if (source.kind === 'google_sheet') {
        return NextResponse.json(await syncSheet(db, source, 400))
      }
      const days = typeof body.days === 'number' && body.days >= 1 && body.days <= 90 ? body.days : 90
      return NextResponse.json(await pullFormLeads(db, source, Date.now() - days * 86_400_000))
    } catch (err) {
      return NextResponse.json({ error: errorText(err) }, { status: 502 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
