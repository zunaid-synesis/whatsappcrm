import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { MAX_SCRIPTS, SCRIPT_COLUMNS, cleanScriptInput } from '@/lib/scripts/core'

// Call scripts (CC5). Everyone reads them; admins write them in Settings → Calling.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin().from('call_scripts').select(SCRIPT_COLUMNS).eq('account_id', accountId).order('position').order('created_at')
    if (error) throw error
    return NextResponse.json({ scripts: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const clean = cleanScriptInput((await request.json().catch(() => null)) as Record<string, unknown> | null)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const db = supabaseAdmin()
    if (clean.script.stage_id) {
      const { data } = await db.from('lead_stages').select('id').eq('id', clean.script.stage_id).eq('account_id', accountId).maybeSingle()
      if (!data) return NextResponse.json({ error: 'Unknown stage.' }, { status: 400 })
    }
    const { data: existing, count } = await db.from('call_scripts').select('position', { count: 'exact' }).eq('account_id', accountId).order('position', { ascending: false }).limit(1)
    if ((count ?? 0) >= MAX_SCRIPTS) return NextResponse.json({ error: `Up to ${MAX_SCRIPTS} scripts.` }, { status: 400 })
    const position = ((existing?.[0]?.position as number | undefined) ?? -1) + 1
    const { data, error } = await db.from('call_scripts').insert({ account_id: accountId, ...clean.script, position, updated_by: userId }).select(SCRIPT_COLUMNS).single()
    if (error) throw error
    return NextResponse.json({ script: data }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
