import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { CRITERION_COLUMNS, MAX_CRITERIA, cleanCriterionInput } from '@/lib/calls/qa'

// CC7 scorecard (Settings → Calling). Everyone reads it; admins change it.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin().from('qa_criteria').select(CRITERION_COLUMNS).eq('account_id', accountId).order('position').order('created_at')
    if (error) throw error
    return NextResponse.json({ criteria: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const clean = cleanCriterionInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const db = supabaseAdmin()
    const { data: last, count } = await db.from('qa_criteria').select('position', { count: 'exact' }).eq('account_id', accountId).order('position', { ascending: false }).limit(1)
    if ((count ?? 0) >= MAX_CRITERIA) return NextResponse.json({ error: `Up to ${MAX_CRITERIA} criteria.` }, { status: 400 })
    const position = ((last?.[0]?.position as number | undefined) ?? -1) + 1
    const { data, error } = await db.from('qa_criteria').insert({ account_id: accountId, ...clean.criterion, position }).select(CRITERION_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ criterion: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
