import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// The Email page's list: one thread per contact, newest first.
export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0)
    const db = supabaseAdmin()
    const { data, error } = await db.rpc('email_threads', { p_account_id: accountId, p_limit: 51, p_offset: offset })
    if (error) throw error
    const rows = (data ?? []) as { contact_id: string; last_at: string; subject: string; snippet: string; direction: string; unread: number; total: number }[]
    const page = rows.slice(0, 50)
    const ids = page.map((r) => r.contact_id)
    const { data: contacts } = ids.length
      ? await db.from('contacts').select('id, name, email').eq('account_id', accountId).in('id', ids)
      : { data: [] }
    const byId = new Map((contacts ?? []).map((c) => [c.id as string, c]))
    return NextResponse.json({
      threads: page.map((r) => ({
        ...r,
        unread: Number(r.unread),
        total: Number(r.total),
        name: (byId.get(r.contact_id)?.name as string | null) ?? null,
        email: (byId.get(r.contact_id)?.email as string | null) ?? null,
      })),
      next: rows.length > 50 ? offset + 50 : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
