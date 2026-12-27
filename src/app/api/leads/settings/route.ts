import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanLeadSettings, type LeadSettings } from '@/lib/leads/core'

const ROTATION_ROLES = ['owner', 'admin', 'agent']

async function load(accountId: string) {
  const db = supabaseAdmin()
  const [{ data: account, error }, { data: people }] = await Promise.all([
    db
      .from('accounts')
      .select('leads_from_chats, lead_round_robin, lead_round_robin_members, lead_round_robin_last')
      .eq('id', accountId)
      .single(),
    db.from('profiles').select('user_id, full_name, account_role, created_at').eq('account_id', accountId).order('created_at'),
  ])
  if (error) throw error
  const settings: LeadSettings & { last: string | null } = {
    leads_from_chats: !!account.leads_from_chats,
    lead_round_robin: !!account.lead_round_robin,
    lead_round_robin_members: (account.lead_round_robin_members as string[] | null) ?? [],
    last: (account.lead_round_robin_last as string | null) ?? null,
  }
  const members = (people ?? [])
    .filter((p) => p.user_id && ROTATION_ROLES.includes(String(p.account_role)))
    .map((p) => ({ user_id: p.user_id as string, full_name: (p.full_name as string) || '' }))
  return { settings, members }
}

// "Add every new chat as a lead" and round-robin assignment.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json(await load(accountId))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const { members } = await load(accountId)
    const clean = cleanLeadSettings(body, new Set(members.map((m) => m.user_id)))
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    if (!Object.keys(clean.patch).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    const { error } = await supabaseAdmin().from('accounts').update(clean.patch).eq('id', accountId)
    if (error) throw error
    return NextResponse.json(await load(accountId))
  } catch (err) {
    return toErrorResponse(err)
  }
}
