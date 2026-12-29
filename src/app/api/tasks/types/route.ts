import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { MAX_TYPES, TYPE_COLUMNS, cleanTypeInput } from '@/lib/tasks/core'
import { loadTypes } from '@/lib/tasks/server'

// The task type dropdown (Settings → Tasks).
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ types: await loadTypes(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const clean = cleanTypeInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const db = supabaseAdmin()
    const types = await loadTypes(db, accountId)
    if (types.length >= MAX_TYPES) return NextResponse.json({ error: `Up to ${MAX_TYPES} task types.` }, { status: 400 })
    const position = Math.max(-1, ...types.map((t) => t.position)) + 1
    const { data, error } = await db.from('task_types').insert({ account_id: accountId, ...clean.type, position }).select(TYPE_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ type: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
