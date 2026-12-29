import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { TILES, cleanTiles } from '@/lib/calls/activity'

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data } = await supabaseAdmin().from('account_calling').select('call_tiles').eq('account_id', accountId).maybeSingle()
    return NextResponse.json({ tiles: cleanTiles(data?.call_tiles) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

// Settings → Calling: which tiles the Calls menu shows (admins).
export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as { tiles?: unknown } | null
    if (!Array.isArray(body?.tiles) || !body.tiles.length || body.tiles.some((t) => !(TILES as readonly unknown[]).includes(t))) {
      return NextResponse.json({ error: 'Pick at least one tile.' }, { status: 400 })
    }
    const tiles = cleanTiles(body.tiles)
    const { error } = await supabaseAdmin()
      .from('account_calling')
      .upsert({ account_id: accountId, call_tiles: tiles, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) throw error
    return NextResponse.json({ tiles })
  } catch (err) {
    return toErrorResponse(err)
  }
}
