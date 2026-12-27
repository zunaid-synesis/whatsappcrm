import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanOutcomes } from '@/lib/calls/core'
import { loadOutcomes } from '@/lib/calls/server'

// The after-call card's outcome buttons.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ outcomes: await loadOutcomes(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Save the ordered list (admins).
export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { outcomes?: unknown } | null
    const clean = cleanOutcomes(body?.outcomes)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('account_calling')
      .upsert({ account_id: accountId, call_outcomes: clean.outcomes, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) throw error
    return NextResponse.json({ outcomes: clean.outcomes })
  } catch (err) {
    return toErrorResponse(err)
  }
}
