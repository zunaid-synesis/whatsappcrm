import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'
import { supabaseAdmin } from '@/lib/ai/admin-client'

// Sidebar badge: my open tasks that are due now or overdue.
export async function GET() {
  try {
    const ctx = await getPermissionContext()
    const { count } = await supabaseAdmin()
      .from('tasks')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', ctx.accountId)
      .eq('assignee_id', ctx.userId)
      .eq('status', 'open')
      .lte('due_at', new Date().toISOString())
    return NextResponse.json({ due: count ?? 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
