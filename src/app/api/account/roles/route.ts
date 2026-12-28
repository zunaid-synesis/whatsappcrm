import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { cleanRoleInput, type RoleInput } from '@/lib/auth/permissions'
import { createRole, listRoles, RoleError } from '@/lib/auth/roles-server'

// Settings → Roles. GET: any member (the Members page shows role names). POST: admins.
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    return NextResponse.json({ roles: await listRoles(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const clean = cleanRoleInput(body)
    if ('error' in clean) return NextResponse.json({ error: clean.error }, { status: 400 })
    const role = await createRole(supabaseAdmin(), accountId, clean.input as RoleInput)
    return NextResponse.json({ role }, { status: 201 })
  } catch (err) {
    if (err instanceof RoleError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
