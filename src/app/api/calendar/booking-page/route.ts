import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import {
  DEFAULT_MEETING_TYPE,
  DEFAULT_WEEKLY_HOURS,
  slugify,
  validateBookingPage,
  type BookingPageInput,
} from '@/lib/calendar/availability'
import { PAGE_COLUMNS, TYPE_COLUMNS } from '@/lib/calendar/server'

// The caller's own booking page (or a suggested one if they have none).
export async function GET() {
  try {
    const { userId } = await requireRole('agent')
    const db = supabaseAdmin()
    const { data: page } = await db.from('booking_pages').select(PAGE_COLUMNS).eq('user_id', userId).maybeSingle()
    if (page) {
      const { data: types } = await db.from('meeting_types').select(TYPE_COLUMNS).eq('booking_page_id', page.id).order('position')
      return NextResponse.json({ exists: true, page: { ...page, meeting_types: types ?? [] } })
    }
    const { data: profile } = await db.from('profiles').select('full_name, email').eq('user_id', userId).maybeSingle()
    const base = slugify((profile?.full_name as string | null) || ((profile?.email as string | null) ?? '').split('@')[0] || 'me')
    const suggestion: BookingPageInput = {
      slug: base.length >= 3 ? base : `${base || 'me'}-meet`,
      title: (profile?.full_name as string | null) ?? '',
      welcome_text: null,
      enabled: false,
      timezone: 'UTC',
      weekly_hours: DEFAULT_WEEKLY_HOURS,
      date_overrides: [],
      fixed_meeting_url: null,
      meeting_types: [DEFAULT_MEETING_TYPE],
      notify_customer: true,
      reminder_offsets_min: [1440, 60],
      wa_template: null,
      require_approval: true,
    }
    return NextResponse.json({ exists: false, page: suggestion })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Create or update the caller's booking page and its meeting types.
export async function PUT(request: Request) {
  try {
    const { userId } = await requireRole('agent')
    const limit = checkRateLimit(`booking-page:${userId}`, { limit: 30, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)

    const v = validateBookingPage(await request.json().catch(() => null))
    if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 })
    const input = v.value
    const db = supabaseAdmin()

    const { data: taken } = await db.from('booking_pages').select('user_id').eq('slug', input.slug).maybeSingle()
    if (taken && taken.user_id !== userId) {
      return NextResponse.json({ error: 'That link name is already used. Try another.' }, { status: 409 })
    }

    const pageRow = {
      user_id: userId,
      slug: input.slug,
      title: input.title,
      welcome_text: input.welcome_text,
      enabled: input.enabled,
      timezone: input.timezone,
      weekly_hours: input.weekly_hours,
      date_overrides: input.date_overrides,
      fixed_meeting_url: input.fixed_meeting_url,
      notify_customer: input.notify_customer,
      reminder_offsets_min: input.reminder_offsets_min,
      wa_template: input.wa_template,
      require_approval: input.require_approval,
      updated_at: new Date().toISOString(),
    }
    const { data: page, error: pageErr } = await db
      .from('booking_pages')
      .upsert(pageRow, { onConflict: 'user_id' })
      .select('id')
      .single()
    if (pageErr) {
      if ((pageErr as { code?: string }).code === '23505') {
        return NextResponse.json({ error: 'That link name is already used. Try another.' }, { status: 409 })
      }
      throw pageErr
    }

    // Sync meeting types: keep ids that came back, drop the rest.
    const { data: existing } = await db.from('meeting_types').select('id, slug').eq('booking_page_id', page.id)
    const existingIds = new Set((existing ?? []).map((t) => t.id as string))
    const keep = new Set(input.meeting_types.map((t) => t.id).filter((id): id is string => !!id && existingIds.has(id)))
    const toDelete = [...existingIds].filter((id) => !keep.has(id))
    if (toDelete.length) {
      const { error } = await db.from('meeting_types').delete().in('id', toDelete)
      if (error) throw error
    }
    // Free up slugs first so swapping two types' slugs can't collide.
    for (const t of input.meeting_types) {
      if (t.id && keep.has(t.id)) {
        await db.from('meeting_types').update({ slug: `tmp-${t.id.slice(0, 8)}` }).eq('id', t.id)
      }
    }
    for (const [position, t] of input.meeting_types.entries()) {
      const row = {
        booking_page_id: page.id,
        slug: t.slug,
        name: t.name,
        description: t.description,
        duration_min: t.duration_min,
        slot_step_min: t.slot_step_min,
        buffer_before_min: t.buffer_before_min,
        buffer_after_min: t.buffer_after_min,
        min_notice_min: t.min_notice_min,
        max_days_ahead: t.max_days_ahead,
        require_email: t.require_email,
        ask_company: t.ask_company,
        enabled: t.enabled,
        position,
      }
      const { error } =
        t.id && keep.has(t.id)
          ? await db.from('meeting_types').update(row).eq('id', t.id)
          : await db.from('meeting_types').insert(row)
      if (error) throw error
    }

    const { data: saved } = await db.from('booking_pages').select(PAGE_COLUMNS).eq('id', page.id).single()
    const { data: types } = await db.from('meeting_types').select(TYPE_COLUMNS).eq('booking_page_id', page.id).order('position')
    return NextResponse.json({ exists: true, page: { ...saved, meeting_types: types ?? [] } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
