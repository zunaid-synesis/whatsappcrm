import { createHash } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

/** SHA-256 hex of the endpoint, so the page can spot "this device". */
function fingerprint(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex')
}

// The caller's own devices. Never returns the endpoint or keys.
export async function GET() {
  try {
    const { userId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin()
      .from('push_subscriptions')
      .select('id, endpoint, device_label, created_at, last_used_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
    if (error) throw error
    return NextResponse.json({
      devices: (data ?? []).map((d) => ({
        id: d.id,
        label: d.device_label,
        created_at: d.created_at,
        last_used_at: d.last_used_at,
        fingerprint: fingerprint(d.endpoint as string),
      })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Remove one of the caller's devices.
export async function DELETE(request: Request) {
  try {
    const { userId } = await getCurrentAccount()
    const id = new URL(request.url).searchParams.get('id') ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 })
    }
    const { error } = await supabaseAdmin()
      .from('push_subscriptions')
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
