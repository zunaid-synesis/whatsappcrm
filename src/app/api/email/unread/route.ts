import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// Unread received emails, for the sidebar badge.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { count, error } = await supabaseAdmin()
      .from('emails')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('direction', 'in')
      .is('read_at', null)
    if (error) throw error
    return NextResponse.json({ unread: count ?? 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
