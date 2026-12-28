// Server-side permission checks (CC1). Server-only: imports account.ts.

import { ForbiddenError, getCurrentAccount, type AccountContext } from "./account";
import { effectivePermissions, type Permission } from "./permissions";

export interface PermissionContext extends AccountContext {
  permissions: Permission[];
  roleId: string | null;
  roleName: string | null;
}

/** The caller's account context plus their role and permissions. */
export async function getPermissionContext(): Promise<PermissionContext> {
  return withPermissions(await getCurrentAccount());
}

/** Add role and permissions to a context a route already has. */
export async function withPermissions(ctx: AccountContext): Promise<PermissionContext> {
  if (ctx.role === "owner") return { ...ctx, permissions: effectivePermissions("owner", null), roleId: null, roleName: null };
  const { data: profile } = await ctx.supabase
    .from("profiles")
    .select("custom_role_id")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  const roleId = (profile?.custom_role_id as string | null | undefined) ?? null;
  let rolePermissions: string[] = [];
  let roleName: string | null = null;
  if (roleId) {
    const { data: role } = await ctx.supabase
      .from("account_roles")
      .select("name, permissions")
      .eq("id", roleId)
      .eq("account_id", ctx.accountId)
      .maybeSingle();
    rolePermissions = (role?.permissions as string[] | undefined) ?? [];
    roleName = (role?.name as string | undefined) ?? null;
  }
  return { ...ctx, permissions: effectivePermissions(ctx.role, rolePermissions), roleId, roleName };
}

export function can(ctx: Pick<PermissionContext, "permissions">, permission: Permission): boolean {
  return ctx.permissions.includes(permission);
}

/** Throws ForbiddenError (403) unless the caller has the permission. */
export async function requirePermission(permission: Permission): Promise<PermissionContext> {
  const ctx = await getPermissionContext();
  if (!can(ctx, permission)) throw new ForbiddenError("You don't have permission to do this.");
  return ctx;
}
