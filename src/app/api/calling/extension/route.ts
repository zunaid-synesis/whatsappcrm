import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// The caller's own extension / SIP user, sent to the phone system with
// each call request so it rings the right desk phone or softphone.
export async function PUT(request: Request) {
  try {
    const { userId } = await requireRole('agent')
    const body = (await request.json().catch(() => null)) as { extension?: unknown } | null
    const ext = body?.extension
    let value: string | null
    if (ext === null || ext === '') value = null
    else if (typeof ext === 'string' && /^[A-Za-z0-9_.@+*#-]{1,64}$/.test(ext.trim())) value = ext.trim()
    else return NextResponse.json({ error: 'Extension: up to 64 letters, digits or _.@+*#-' }, { status: 400 })

    const { error } = await supabaseAdmin().from('profiles').update({ phone_extension: value }).eq('user_id', userId)
    if (error) throw error
    return NextResponse.json({ extension: value })
  } catch (err) {
    return toErrorResponse(err)
  }
}
