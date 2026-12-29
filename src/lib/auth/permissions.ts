// ============================================================
// Call-center permissions (CC1) — pure, no I/O.
//
// A member's role (account_roles row) has an access level (`base_role`,
// the older AccountRole that existing checks and row rules use) and a
// list of the permissions below. Owners and admin-level roles have every
// permission. `has_permission` in migration 094 mirrors `hasPermission`.
// ============================================================

import type { AccountRole } from "./roles";

export const PERMISSIONS = [
  "leads.view_all",
  "leads.assign",
  "leads.filter",
  "leads.export",
  "calls.view_all",
  "calls.qa",
  "phone.manage_others",
  "tasks.view_team",
  "email.bulk",
  "leaderboard.view",
  "app_users.view",
  "email_templates.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** Groups for the Settings → Roles screen. */
export const PERMISSION_GROUPS: { key: "leads" | "calls" | "team"; permissions: Permission[] }[] = [
  { key: "leads", permissions: ["leads.view_all", "leads.assign", "leads.filter", "leads.export"] },
  { key: "calls", permissions: ["calls.view_all", "calls.qa", "phone.manage_others"] },
  { key: "team", permissions: ["tasks.view_team", "email.bulk", "leaderboard.view", "app_users.view", "email_templates.manage"] },
];

export const BASE_ROLES: readonly Exclude<AccountRole, "owner">[] = ["admin", "agent", "viewer"];

export type SystemRoleKey = "admin" | "team_lead" | "agent" | "viewer";

export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (PERMISSIONS as readonly string[]).includes(value);
}

/** The permissions a member really has. */
export function effectivePermissions(role: AccountRole, rolePermissions: readonly string[] | null | undefined): Permission[] {
  if (role === "owner" || role === "admin") return [...PERMISSIONS];
  return PERMISSIONS.filter((p) => (rolePermissions ?? []).includes(p));
}

export function hasPermission(role: AccountRole, rolePermissions: readonly string[] | null | undefined, permission: Permission): boolean {
  return effectivePermissions(role, rolePermissions).includes(permission);
}

export interface RoleInput {
  name: string;
  description: string | null;
  base_role: Exclude<AccountRole, "owner">;
  permissions: Permission[];
}

/**
 * Check a role from the Settings form. `partial` allows leaving fields out
 * (PATCH). Unknown permissions are refused; duplicates are dropped; an
 * admin-level role always stores every permission.
 */
export function cleanRoleInput(
  body: Record<string, unknown> | null,
  partial = false,
): { input: Partial<RoleInput> } | { error: string } {
  if (!body || typeof body !== "object") return { error: "Invalid request." };
  const input: Partial<RoleInput> = {};

  if (body.name !== undefined || !partial) {
    if (typeof body.name !== "string" || !body.name.trim()) return { error: "Give the role a name." };
    const name = body.name.trim().replace(/\s+/g, " ");
    if (name.length > 40) return { error: "Role names can be up to 40 characters." };
    if (name.toLowerCase() === "owner") return { error: "“Owner” is reserved." };
    input.name = name;
  }

  if (body.description !== undefined) {
    if (body.description !== null && typeof body.description !== "string") return { error: "Invalid description." };
    const d = typeof body.description === "string" ? body.description.trim() : "";
    if (d.length > 200) return { error: "Descriptions can be up to 200 characters." };
    input.description = d || null;
  } else if (!partial) input.description = null;

  if (body.base_role !== undefined || !partial) {
    if (!BASE_ROLES.includes(body.base_role as Exclude<AccountRole, "owner">)) return { error: "Choose an access level." };
    input.base_role = body.base_role as Exclude<AccountRole, "owner">;
  }

  if (body.permissions !== undefined || !partial) {
    if (!Array.isArray(body.permissions)) return { error: "Invalid permissions." };
    const bad = body.permissions.find((p) => !isPermission(p));
    if (bad !== undefined) return { error: `Unknown permission: ${String(bad).slice(0, 40)}` };
    input.permissions = PERMISSIONS.filter((p) => (body.permissions as unknown[]).includes(p));
  }

  if (input.base_role === "admin") input.permissions = [...PERMISSIONS];
  return { input };
}
