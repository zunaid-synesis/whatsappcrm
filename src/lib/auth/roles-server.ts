// Settings → Roles data access (CC1). Server-only.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { RoleInput } from "./permissions";

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  base_role: "admin" | "agent" | "viewer";
  permissions: string[];
  system_key: string | null;
  position: number;
  members: number;
  invitations: number;
}

const COLS = "id, name, description, base_role, permissions, system_key, position";

export async function listRoles(db: SupabaseClient, accountId: string): Promise<RoleRow[]> {
  const [{ data: roles, error }, { data: members }, { data: invites }] = await Promise.all([
    db.from("account_roles").select(COLS).eq("account_id", accountId).order("position").order("created_at"),
    db.from("profiles").select("custom_role_id").eq("account_id", accountId).not("custom_role_id", "is", null),
    db.from("account_invitations").select("custom_role_id").eq("account_id", accountId).is("accepted_at", null)
      .gt("expires_at", new Date().toISOString()).not("custom_role_id", "is", null),
  ]);
  if (error) throw error;
  const count = (rows: { custom_role_id: string | null }[] | null, id: string) =>
    (rows ?? []).filter((r) => r.custom_role_id === id).length;
  return (roles ?? []).map((r) => ({
    ...(r as Omit<RoleRow, "members" | "invitations">),
    members: count(members, r.id as string),
    invitations: count(invites, r.id as string),
  }));
}

export class RoleError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function nameTaken(err: { code?: string } | null): boolean {
  return err?.code === "23505";
}

export async function createRole(db: SupabaseClient, accountId: string, input: RoleInput): Promise<RoleRow> {
  const { data: last } = await db.from("account_roles").select("position").eq("account_id", accountId)
    .order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await db.from("account_roles")
    .insert({ account_id: accountId, ...input, position: ((last?.position as number | undefined) ?? 0) + 1 })
    .select(COLS).single();
  if (nameTaken(error)) throw new RoleError("A role with this name already exists.", 409);
  if (error || !data) throw error ?? new Error("insert failed");
  return { ...(data as Omit<RoleRow, "members" | "invitations">), members: 0, invitations: 0 };
}

export async function updateRole(db: SupabaseClient, accountId: string, id: string, input: Partial<RoleInput>): Promise<void> {
  const { data: role } = await db.from("account_roles").select("id, system_key, base_role")
    .eq("id", id).eq("account_id", accountId).maybeSingle();
  if (!role) throw new RoleError("Role not found.", 404);
  // The ready Admin role always has everything; ready roles keep their access level
  // so the fallback for each level stays valid.
  if (role.system_key === "admin" && (input.permissions || input.base_role)) {
    throw new RoleError("The Admin role always has every permission.", 400);
  }
  if (role.system_key && input.base_role && input.base_role !== role.base_role) {
    throw new RoleError("The access level of a ready-made role can't change. Create a new role instead.", 400);
  }
  const { error } = await db.from("account_roles")
    .update({ ...input, updated_at: new Date().toISOString() }).eq("id", id).eq("account_id", accountId);
  if (nameTaken(error)) throw new RoleError("A role with this name already exists.", 409);
  if (error) throw error;
  if (input.base_role && input.base_role !== role.base_role) {
    // Members keep this role; their access level follows it.
    const { error: e2 } = await db.from("profiles").update({ account_role: input.base_role })
      .eq("account_id", accountId).eq("custom_role_id", id).neq("account_role", "owner");
    if (e2) throw e2;
    await db.from("account_invitations").update({ role: input.base_role })
      .eq("account_id", accountId).eq("custom_role_id", id).is("accepted_at", null);
  }
}

export async function deleteRole(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { data: role } = await db.from("account_roles").select("id, system_key")
    .eq("id", id).eq("account_id", accountId).maybeSingle();
  if (!role) throw new RoleError("Role not found.", 404);
  if (role.system_key) throw new RoleError("Ready-made roles can't be deleted.", 400);
  const { count } = await db.from("profiles").select("user_id", { count: "exact", head: true })
    .eq("account_id", accountId).eq("custom_role_id", id);
  if ((count ?? 0) > 0) throw new RoleError(`${count} member(s) have this role. Give them another role first.`, 409);
  const { error } = await db.from("account_roles").delete().eq("id", id).eq("account_id", accountId);
  if (error) throw error;
}
