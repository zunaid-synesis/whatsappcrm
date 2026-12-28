import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { canDecide, decidePair, getPair } from '@/lib/duplicates/review'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
type Params = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const pair = await getPair(supabaseAdmin(), ctx, id)
    if (!pair) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ pair: { ...pair, can_decide: canDecide(ctx, pair) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// "Not a duplicate", "Later", or reopen a pair.
export async function PATCH(request: Request, { params }: Params) {
  try {
    const ctx = await getCurrentAccount()
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null
    const action = body?.action === 'not_duplicate' || body?.action === 'later' || body?.action === 'reopen' ? body.action : null
    if (!action) return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
    const db = supabaseAdmin()
    const pair = await getPair(db, ctx, id)
    if (!pair) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (!canDecide(ctx, pair)) return NextResponse.json({ error: 'You can only decide on records you can edit.' }, { status: 403 })
    await decidePair(db, ctx, id, action)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
