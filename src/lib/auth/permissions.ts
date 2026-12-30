// ============================================================
// Call-center permissions (CC1) — pure, no I/O.
//
// A member's role (account_roles row) has an access level (`base_role`,
// the older AccountRole that existing checks and row rules use) and a
// list of the permissions below. Owners and admin-level roles have every
// permission. `has_permission` in migration 094 mirrors `hasPermission`.
// ============================================================

import type { AccountRole } from "./roles";

/** One per menu page: members without it don't see the page in the menu and can't open it. */
export const PAGE_PERMISSIONS = [
  "page.dashboard",
  "page.my_day",
  "page.inbox",
  "page.leads",
  "page.tasks",
  "page.calls",
  "page.email",
  "page.duplicates",
  "page.calendar",
  "page.contacts",
  "page.pipelines",
  "page.broadcasts",
  "page.automations",
  "page.flows",
  "page.agents",
  "page.accounts_created",
] as const;

export const PERMISSIONS = [
  ...PAGE_PERMISSIONS,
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
export const PERMISSION_GROUPS: { key: "pages" | "leads" | "calls" | "team"; permissions: Permission[] }[] = [
  { key: "pages", permissions: [...PAGE_PERMISSIONS] },
  { key: "leads", permissions: ["leads.view_all", "leads.assign", "leads.filter", "leads.export"] },
  { key: "calls", permissions: ["calls.view_all", "calls.qa", "phone.manage_others"] },
  { key: "team", permissions: ["tasks.view_team", "email.bulk", "leaderboard.view", "app_users.view", "email_templates.manage"] },
];

/**
 * Every menu page and what it needs. `perm` is the page permission (or the feature permission for
 * pages that are a feature: Filters, App users, Leaderboard). Pages without one (Notifications,
 * Settings) are open to every member. Longest prefix wins, so /email/templates follows /email.
 */
export const PAGES: { href: string; labelKey: string; perm: Permission }[] = [
  { href: "/dashboard", labelKey: "dashboard", perm: "page.dashboard" },
  { href: "/my-day", labelKey: "myDay", perm: "page.my_day" },
  { href: "/inbox", labelKey: "inbox", perm: "page.inbox" },
  { href: "/leads", labelKey: "leads", perm: "page.leads" },
  { href: "/tasks", labelKey: "tasks", perm: "page.tasks" },
  { href: "/calls", labelKey: "calls", perm: "page.calls" },
  { href: "/filters", labelKey: "filters", perm: "leads.filter" },
  { href: "/app-users", labelKey: "appUsers", perm: "app_users.view" },
  { href: "/accounts-created", labelKey: "accountsCreated", perm: "page.accounts_created" },
  { href: "/leaderboard", labelKey: "leaderboard", perm: "leaderboard.view" },
  { href: "/email", labelKey: "email", perm: "page.email" },
  { href: "/duplicates", labelKey: "duplicates", perm: "page.duplicates" },
  { href: "/calendar", labelKey: "calendar", perm: "page.calendar" },
  { href: "/contacts", labelKey: "contacts", perm: "page.contacts" },
  { href: "/pipelines", labelKey: "pipelines", perm: "page.pipelines" },
  { href: "/broadcasts", labelKey: "broadcasts", perm: "page.broadcasts" },
  { href: "/automations", labelKey: "automations", perm: "page.automations" },
  { href: "/flows", labelKey: "flows", perm: "page.flows" },
  { href: "/agents", labelKey: "aiAgents", perm: "page.agents" },
];

/** The permission a page path needs, or null when every member may open it. */
export function pagePermissionFor(pathname: string): Permission | null {
  let best: { href: string; perm: Permission } | null = null;
  for (const p of PAGES) {
    if ((pathname === p.href || pathname.startsWith(`${p.href}/`)) && (!best || p.href.length > best.href.length)) best = p;
  }
  return best?.perm ?? null;
}

/** The first page this member may open (where to send them from a page they can't). */
export function firstAllowedPage(permissions: readonly string[]): string {
  return PAGES.find((p) => permissions.includes(p.perm))?.href ?? "/notifications";
}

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
