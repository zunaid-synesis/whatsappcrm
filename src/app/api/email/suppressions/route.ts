import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requirePermission } from '@/lib/auth/permissions-server'
import { isEmail } from '@/lib/email/core'
import { cleanSuppressionEmails } from '@/lib/bulk-email/core'

// CC12: the do-not-email list.
export async function GET(request: Request) {
  try {
    const ctx = await requirePermission('email.bulk')
    const q = (new URL(request.url).searchParams.get('q') ?? '').replace(/[%,()*\\]/g, '').trim().toLowerCase().slice(0, 100)
    let query = supabaseAdmin().from('email_suppressions').select('email, reason, created_at', { count: 'exact' }).eq('account_id', ctx.accountId)
    if (q) query = query.ilike('email', `%${q}%`)
    const { data, count, error } = await query.order('created_at', { ascending: false }).limit(200)
    if (error) throw error
    return NextResponse.json({ suppressions: data ?? [], total: count ?? 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePermission('email.bulk')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const emails = cleanSuppressionEmails(body?.emails)
    if (!emails.length) return NextResponse.json({ error: 'Enter at least one valid email address.' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('email_suppressions')
      .upsert(emails.map((email) => ({ account_id: ctx.accountId, email, reason: 'manual', created_by: ctx.userId })), { onConflict: 'account_id,email', ignoreDuplicates: true })
    if (error) throw error
    return NextResponse.json({ added: emails.length })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requirePermission('email.bulk')
    const email = (new URL(request.url).searchParams.get('email') ?? '').trim().toLowerCase()
    if (!isEmail(email)) return NextResponse.json({ error: 'Invalid email' }, { status: 400 })
    const { error } = await supabaseAdmin().from('email_suppressions').delete().eq('account_id', ctx.accountId).eq('email', email)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
