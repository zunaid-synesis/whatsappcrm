import { NextResponse } from 'next/server'
import { toErrorResponse } from '@/lib/auth/account'
import { getPermissionContext } from '@/lib/auth/permissions-server'

// The signed-in member's role and permissions, for hiding what they can't use.
export async function GET() {
  try {
    const ctx = await getPermissionContext()
    return NextResponse.json({ role: ctx.role, roleId: ctx.roleId, roleName: ctx.roleName, permissions: ctx.permissions })
  } catch (err) {
    return toErrorResponse(err)
  }
}
