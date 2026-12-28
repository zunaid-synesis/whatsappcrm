import { NextResponse, after } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRecords } from '@/lib/duplicates/server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Check contacts or leads saved from the browser (contact form, import).
// Answers at once; the check runs after the response and never fails it.
export async function POST(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const body = (await request.json().catch(() => null)) as { kind?: unknown; ids?: unknown } | null
    const kind = body?.kind === 'lead' ? 'lead' : body?.kind === 'contact' ? 'contact' : null
    const ids = Array.isArray(body?.ids) ? (body.ids as unknown[]).filter((x): x is string => typeof x === 'string' && UUID.test(x)).slice(0, 500) : []
    if (!kind || !ids.length) return NextResponse.json({ error: 'Nothing to check.' }, { status: 400 })
    after(() => checkRecords(supabaseAdmin(), accountId, kind, ids).then(() => undefined))
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
