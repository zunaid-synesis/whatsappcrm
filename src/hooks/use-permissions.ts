'use client';

import { useEffect, useState } from 'react';
import { isPermission, type Permission } from '@/lib/auth/permissions';

export interface MyPermissions {
  roleId: string | null;
  roleName: string | null;
  permissions: Permission[];
}

let cached: Promise<MyPermissions> | null = null;
const NONE: MyPermissions = { roleId: null, roleName: null, permissions: [] };

/** Load (once per page) the signed-in member's role and permissions. */
export function loadPermissions(): Promise<MyPermissions> {
  cached ??= fetch('/api/account/permissions')
    .then((r) => (r.ok ? r.json() : NONE))
    .then((d: { roleId?: string | null; roleName?: string | null; permissions?: unknown[] }) => ({
      roleId: d.roleId ?? null,
      roleName: d.roleName ?? null,
      permissions: (d.permissions ?? []).filter(isPermission),
    }))
    .catch(() => {
      cached = null;
      return NONE;
    });
  return cached;
}

/** Forget the cached permissions (after roles change). */
export function resetPermissions(): void {
  cached = null;
}

/** The member's permissions; empty until loaded, so nothing flashes. */
export function usePermissions(): MyPermissions & { loaded: boolean; can: (p: Permission) => boolean } {
  const [state, setState] = useState<MyPermissions | null>(null);
  useEffect(() => {
    let live = true;
    void loadPermissions().then((p) => live && setState(p));
    return () => {
      live = false;
    };
  }, []);
  const p = state ?? NONE;
  return { ...p, loaded: state !== null, can: (perm) => p.permissions.includes(perm) };
}
