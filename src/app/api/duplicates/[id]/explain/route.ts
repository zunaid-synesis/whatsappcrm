import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { explainPair } from '@/lib/duplicates/ai'
import { getPair } from '@/lib/duplicates/review'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Params = { params: Promise<{ id: string }> }

export const maxDuration = 30

// AI's one-line reason and suggested record to keep, for a possible match.
// Saved on the suggestion; null without AI. Never merges anything.
export async function POST(_request: Request, { params }: Params) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const pair = await getPair(db, ctx, id)
    if (!pair) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (pair.ai_reason) return NextResponse.json({ ai_reason: pair.ai_reason, ai_keep: pair.ai_keep })
    if (pair.strength !== 'possible') return NextResponse.json({ ai_reason: null, ai_keep: null })
    const result = await explainPair(db, ctx.accountId, pair.kind, pair.reason, pair.a, pair.b)
    if (!result) return NextResponse.json({ ai_reason: null, ai_keep: null })
    await db.from('duplicate_suggestions').update({ ai_reason: result.reason, ai_keep: result.keep }).eq('id', id).eq('account_id', ctx.accountId)
    return NextResponse.json({ ai_reason: result.reason, ai_keep: result.keep })
  } catch (err) {
    return toErrorResponse(err)
  }
}
