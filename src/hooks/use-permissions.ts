'use client';

import { useEffect, useState } from 'react';
import { isPermission, type Permission } from '@/lib/auth/permissions';

export interface MyPermissions {
  roleId: string | null;
  roleName: string | null;
  permissions: Permission[];
}

let cached: Promise<MyPermissions> | null = null;
let cachedAt = 0;
const listeners = new Set<(p: MyPermissions) => void>();
const NONE: MyPermissions = { roleId: null, roleName: null, permissions: [] };

/** Load (once per page) the signed-in member's role and permissions. */
export function loadPermissions(): Promise<MyPermissions> {
  if (!cached) cachedAt = Date.now();
  cached ??= fetch('/api/account/permissions', { cache: 'no-store' })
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

/** Forget the cached permissions (after roles change) and tell every open view. */
export function resetPermissions(): void {
  cached = null;
  if (listeners.size) void loadPermissions().then((p) => listeners.forEach((l) => l(p)));
}

// An admin may change this member's role at any time: read it again when the tab comes back.
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    if (cached && Date.now() - cachedAt > 30_000) resetPermissions();
  });
}

/** The member's permissions; empty until loaded, so nothing flashes. */
export function usePermissions(): MyPermissions & { loaded: boolean; can: (p: Permission) => boolean } {
  const [state, setState] = useState<MyPermissions | null>(null);
  useEffect(() => {
    let live = true;
    const update = (p: MyPermissions) => live && setState(p);
    listeners.add(update);
    void loadPermissions().then(update);
    return () => {
      live = false;
      listeners.delete(update);
    };
  }, []);
  const p = state ?? NONE;
  return { ...p, loaded: state !== null, can: (perm) => p.permissions.includes(perm) };
}
