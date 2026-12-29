import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { MAX_SAVED_PER_USER, SAVED_FILTER_COLUMNS, cleanSavedInput } from '@/lib/filters/core'
import { activityKinds } from '@/lib/filters/server'

// CC8: my saved filters plus the ones teammates shared.
export async function GET() {
  try {
    const ctx = await requirePermission('leads.filter')
    const { data, error } = await supabaseAdmin()
      .from('saved_filters')
      .select(SAVED_FILTER_COLUMNS)
      .eq('account_id', ctx.accountId)
      .or(`owner_id.eq.${ctx.userId},shared.eq.true`)
      .order('name')
    if (error) throw error
    return NextResponse.json({ filters: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('leads.filter')
    const db = supabaseAdmin()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanSavedInput(body, await activityKinds(db, ctx.accountId))
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const { count } = await db.from('saved_filters').select('id', { count: 'exact', head: true }).eq('account_id', ctx.accountId).eq('owner_id', ctx.userId)
    if ((count ?? 0) >= MAX_SAVED_PER_USER) return NextResponse.json({ error: `You can keep up to ${MAX_SAVED_PER_USER} filters.` }, { status: 400 })
    const { data, error } = await db
      .from('saved_filters')
      .insert({ account_id: ctx.accountId, owner_id: ctx.userId, shared: false, ...clean.input })
      .select(SAVED_FILTER_COLUMNS)
      .single()
    if (error) throw error
    return NextResponse.json({ filter: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
