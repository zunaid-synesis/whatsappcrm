import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { scanBatch } from '@/lib/duplicates/server'

export const maxDuration = 60

// "Scan for duplicates": one batch per call. The page calls again with
// `next` until it is null, first for contacts, then for leads.
export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { kind?: unknown; cursor?: unknown } | null
    const kind = body?.kind === 'lead' ? 'lead' : 'contact'
    const cursor = typeof body?.cursor === 'string' && body.cursor ? body.cursor : null
    return NextResponse.json(await scanBatch(supabaseAdmin(), accountId, kind, cursor))
  } catch (err) {
    return toErrorResponse(err)
  }
}
