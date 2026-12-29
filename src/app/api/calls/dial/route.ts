import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { findOrCreateBookingContact } from '@/lib/calendar/server'
import { findExistingContact } from '@/lib/contacts/dedupe'
import { accountCountry } from '@/lib/phone/account-country'

/** Digits with an optional leading +, 6–20 digits. */
function cleanDialed(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.replace(/[\s().-]/g, '')
  return /^\+?\d{6,20}$/.test(s) ? s : null
}

async function lookup(accountId: string, number: string) {
  const db = supabaseAdmin()
  const c = await findExistingContact(db, accountId, number, await accountCountry(db, accountId))
  if (!c) return { db, contact: null, lead: null }
  const { data: lead } = await db.from('leads').select('id, name, owner_id').eq('account_id', accountId).eq('contact_id', c.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
  return { db, contact: { id: c.id as string, name: (c.name as string | null) ?? null, phone: c.phone as string }, lead: lead ? { id: lead.id as string, name: (lead.name as string | null) ?? null } : null }
}

// CC6 dialer: who has this number? ?number=
export async function GET(request: Request) {
  try {
    const ctx = await getPermissionContext()
    const number = cleanDialed(new URL(request.url).searchParams.get('number'))
    if (!number) return NextResponse.json({ error: 'Type a phone number (6–20 digits).' }, { status: 400 })
    const { contact, lead } = await lookup(ctx.accountId, number)
    return NextResponse.json({ number, contact, lead })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Make a contact for a new number so the call can be placed and logged.
export async function POST(request: Request) {
  try {
    const ctx = await getPermissionContext()
    if (ctx.role === 'viewer') return NextResponse.json({ error: 'Viewers cannot place calls.' }, { status: 403 })
    const body = (await request.json().catch(() => null)) as { number?: unknown; name?: unknown } | null
    const number = cleanDialed(body?.number)
    if (!number) return NextResponse.json({ error: 'Type a phone number (6–20 digits).' }, { status: 400 })
    const found = await lookup(ctx.accountId, number)
    if (found.contact) return NextResponse.json({ number, contact: found.contact, lead: found.lead, created: false })
    const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
    const id = await findOrCreateBookingContact(found.db, ctx.accountId, ctx.userId, { name: name || number, phone: number, email: null, company: null })
    if (!id) return NextResponse.json({ error: 'Could not save the number as a contact.' }, { status: 500 })
    return NextResponse.json({ number, contact: { id, name: name || null, phone: number }, lead: null, created: true }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
