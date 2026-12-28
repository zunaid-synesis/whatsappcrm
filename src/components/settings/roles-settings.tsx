'use client';

import { useEffect, useState } from 'react';
import { Loader2, Lock, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCan } from '@/hooks/use-can';
import { resetPermissions } from '@/hooks/use-permissions';
import { PERMISSION_GROUPS, PERMISSIONS, type Permission } from '@/lib/auth/permissions';
import { SettingsPanelHead } from './settings-panel-head';

type BaseRole = 'admin' | 'agent' | 'viewer';

interface Role {
  id: string;
  name: string;
  description: string | null;
  base_role: BaseRole;
  permissions: string[];
  system_key: string | null;
  members: number;
  invitations: number;
}

interface Draft {
  id: string | null;
  name: string;
  description: string;
  base_role: BaseRole;
  permissions: Permission[];
  system_key: string | null;
}

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

const permKey = (p: Permission) => p.replace('.', '_');

/** Settings → Roles: owners and admins create roles and pick what each can do. */
export function RolesSettings() {
  const t = useTranslations('Roles');
  const canEdit = useCan('manage-members');
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const load = () =>
    fetch('/api/account/roles')
      .then((r) => (r.ok ? r.json() : { roles: [] }))
      .then((d: { roles?: Role[] }) => setRoles(d.roles ?? []))
      .catch(() => setRoles([]));

  useEffect(() => {
    void load();
  }, []);

  const edit = (r: Role) =>
    setDraft({
      id: r.id,
      name: r.name,
      description: r.description ?? '',
      base_role: r.base_role,
      permissions: PERMISSIONS.filter((p) => r.permissions.includes(p)),
      system_key: r.system_key,
    });

  const create = () =>
    setDraft({ id: null, name: '', description: '', base_role: 'agent', permissions: ['leaderboard.view'], system_key: null });

  const toggle = (p: Permission) =>
    setDraft((d) => d && { ...d, permissions: d.permissions.includes(p) ? d.permissions.filter((x) => x !== p) : [...d.permissions, p] });

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const body: Record<string, unknown> = { name: draft.name, description: draft.description || null };
      if (draft.system_key !== 'admin') body.permissions = draft.permissions;
      if (!draft.system_key) body.base_role = draft.base_role;
      const res = await fetch(draft.id ? `/api/account/roles/${draft.id}` : '/api/account/roles', {
        method: draft.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(j.error || t('saveFailed'));
      toast.success(t('saved'));
      resetPermissions();
      setDraft(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (r: Role) => {
    if (!window.confirm(t('deleteConfirm', { name: r.name }))) return;
    const res = await fetch(`/api/account/roles/${r.id}`, { method: 'DELETE' });
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      toast.error(j.error || t('deleteFailed'));
      return;
    }
    toast.success(t('deleted'));
    if (draft?.id === r.id) setDraft(null);
    await load();
  };

  const adminLevel = draft?.base_role === 'admin';

  return (
    <div className="space-y-4">
      <SettingsPanelHead
        title={t('title')}
        description={t('desc')}
        action={
          canEdit && (
            <Button size="sm" onClick={create}>
              <Plus className="size-4" /> {t('newRole')}
            </Button>
          )
        }
      />
      {!canEdit && <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>}

      {roles === null ? (
        <div className="flex justify-center py-8">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {roles.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{r.name}</span>
                    <span className="rounded border border-border px-1.5 text-[11px] text-muted-foreground">{t(`level.${r.base_role}`)}</span>
                    {r.system_key && <Lock className="size-3 text-muted-foreground" aria-label={t('ready')} />}
                  </div>
                  {r.description && <p className="truncate text-xs text-muted-foreground">{r.description}</p>}
                  <p className="text-xs text-muted-foreground">
                    {t('counts', { members: r.members, invitations: r.invitations })} ·{' '}
                    {r.base_role === 'admin' ? t('allPermissions') : t('permissionCount', { count: r.permissions.filter((p) => (PERMISSIONS as readonly string[]).includes(p)).length })}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => edit(r)}>
                      {t('edit')}
                    </Button>
                    {!r.system_key && (
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove(r)} aria-label={t('delete')}>
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {draft && (
        <Card>
          <CardContent className="space-y-4 p-4">
            <h3 className="font-semibold">{draft.id ? t('editTitle', { name: draft.name }) : t('newTitle')}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="role-name">{t('name')}</Label>
                <Input id="role-name" value={draft.name} maxLength={40} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="role-level">{t('levelLabel')}</Label>
                <select
                  id="role-level"
                  className={SELECT}
                  value={draft.base_role}
                  disabled={!!draft.system_key}
                  onChange={(e) => setDraft({ ...draft, base_role: e.target.value as BaseRole })}
                >
                  <option value="admin">{t('level.admin')}</option>
                  <option value="agent">{t('level.agent')}</option>
                  <option value="viewer">{t('level.viewer')}</option>
                </select>
                <p className="text-xs text-muted-foreground">{t(`levelHint.${draft.base_role}`)}</p>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="role-desc">{t('description')}</Label>
              <Input id="role-desc" value={draft.description} maxLength={200} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </div>

            <div className="space-y-3">
              <Label>{t('permissions')}</Label>
              {adminLevel && <p className="text-xs text-muted-foreground">{t('adminHasAll')}</p>}
              {PERMISSION_GROUPS.map((g) => (
                <fieldset key={g.key} className="space-y-1.5">
                  <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t(`group.${g.key}`)}</legend>
                  {g.permissions.map((p) => (
                    <label key={p} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-4"
                        checked={adminLevel || draft.permissions.includes(p)}
                        disabled={adminLevel}
                        onChange={() => toggle(p)}
                      />
                      <span>
                        {t(`perm.${permKey(p)}`)}
                        <span className="block text-xs text-muted-foreground">{t(`permHint.${permKey(p)}`)}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
                {t('cancel')}
              </Button>
              <Button onClick={() => void save()} disabled={saving || !draft.name.trim()}>
                {saving && <Loader2 className="size-4 animate-spin" />} {t('save')}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
