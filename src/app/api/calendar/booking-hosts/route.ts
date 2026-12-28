import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// For the "Book a demo" flow step: team members with a booking page
// that is on, and their enabled meeting types.
export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()
    const { data: members } = await db.from('profiles').select('user_id, full_name, email').eq('account_id', accountId)
    const ids = (members ?? []).map((m) => m.user_id as string)
    if (!ids.length) return NextResponse.json({ hosts: [] })
    const { data: pages } = await db.from('booking_pages').select('id, user_id').in('user_id', ids).eq('enabled', true)
    const pageIds = (pages ?? []).map((p) => p.id as string)
    const { data: types } = pageIds.length
      ? await db.from('meeting_types').select('booking_page_id, slug, name').in('booking_page_id', pageIds).eq('enabled', true).order('position')
      : { data: [] }
    const hosts = (pages ?? []).map((p) => {
      const m = (members ?? []).find((x) => x.user_id === p.user_id)
      return {
        user_id: p.user_id as string,
        name: ((m?.full_name as string | null) || (m?.email as string | null) || 'Member') as string,
        types: (types ?? []).filter((t) => t.booking_page_id === p.id).map((t) => ({ slug: t.slug as string, name: t.name as string })),
      }
    })
    return NextResponse.json({ hosts })
  } catch (err) {
    return toErrorResponse(err)
  }
}
