import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { MergeError, mergePair } from '@/lib/duplicates/review'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Params = { params: Promise<{ id: string }> }

// Merge a suggested pair: one database transaction, no undo (the removed
// record is copied to the merge log). Sends no messages, runs no automations.
export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    const body = (await request.json().catch(() => null)) as { keep_id?: unknown; choices?: unknown } | null
    const keepId = typeof body?.keep_id === 'string' ? body.keep_id : ''
    if (!UUID.test(id) || !UUID.test(keepId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const choices = body?.choices && typeof body.choices === 'object' ? (body.choices as Record<string, unknown>) : null
    try {
      const result = await mergePair(supabaseAdmin(), ctx, id, keepId, choices)
      return NextResponse.json({ ok: true, ...result })
    } catch (err) {
      if (err instanceof MergeError) {
        const status = err.code === 'merge_not_found' ? 409 : err.code === 'merge_failed' ? 500 : 400
        return NextResponse.json({ error: err.code, code: err.code }, { status })
      }
      if (err instanceof Error && err.message === 'forbidden') {
        return NextResponse.json({ error: 'forbidden', code: 'forbidden' }, { status: 403 })
      }
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
