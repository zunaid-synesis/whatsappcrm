import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { signBookingLink } from '@/lib/calendar/link-token'
import { siteOrigin } from '@/lib/calendar/notify'

// "Send booking link" in a chat: my bookable meeting types (GET), and a
// personal link for one of them, tied to this chat's contact (POST).

async function myPage(userId: string) {
  const db = supabaseAdmin()
  const { data: page } = await db.from('booking_pages').select('id, slug, enabled').eq('user_id', userId).maybeSingle()
  if (!page) return { db, page: null, types: [] as { slug: string; name: string; duration_min: number }[] }
  const { data: types } = await db
    .from('meeting_types')
    .select('slug, name, duration_min')
    .eq('booking_page_id', page.id)
    .eq('enabled', true)
    .order('position')
  return { db, page, types: (types ?? []) as { slug: string; name: string; duration_min: number }[] }
}

export async function GET() {
  try {
    const { userId } = await requireRole('agent')
    const { page, types } = await myPage(userId)
    return NextResponse.json({ enabled: !!page?.enabled, types: page?.enabled ? types : [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { userId, accountId } = await requireRole('agent')
    const limit = checkRateLimit(`booking-link:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { conversation_id?: unknown; type?: unknown } | null
    const conversationId = typeof body?.conversation_id === 'string' ? body.conversation_id : ''
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

    const { db, page, types } = await myPage(userId)
    if (!page?.enabled) {
      return NextResponse.json({ error: 'Turn on your booking page in Settings first.' }, { status: 409 })
    }
    const type = types.find((t) => t.slug === body?.type) ?? types[0]
    if (!type) return NextResponse.json({ error: 'Add a meeting type to your booking page first.' }, { status: 409 })

    const { data: conv } = await db
      .from('conversations')
      .select('id, contact_id, contact:contacts(name)')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const token = signBookingLink({ contactId: conv.contact_id as string, conversationId })
    const url = `${siteOrigin(new URL(request.url).origin)}/book/${page.slug}/${type.slug}?t=${token}`
    const contact = (Array.isArray(conv.contact) ? conv.contact[0] : conv.contact) as { name?: string | null } | null
    const first = (contact?.name ?? '').trim().split(/\s+/)[0].replace(/^.*\d.*$/, '')
    const text = `${first ? `Hi ${first}, please` : 'Please'} pick a time that suits you for a ${type.name} (${type.duration_min} min):\n${url}`
    return NextResponse.json({ url, text })
  } catch (err) {
    return toErrorResponse(err)
  }
}
