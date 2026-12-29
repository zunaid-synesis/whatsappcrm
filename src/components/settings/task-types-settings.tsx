'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useCan } from '@/hooks/use-can';
import { api } from '@/components/leads/shared';
import { loadTaskTypes } from '@/components/tasks/shared';
import type { TaskType } from '@/lib/tasks/core';

const COLORS = ['#3b82f6', '#8b5cf6', '#f97316', '#22c55e', '#ef4444', '#eab308', '#06b6d4', '#6b7280'];

/** Settings → Lead sources: the task type dropdown (CC4). */
export function TaskTypesSettings() {
  const t = useTranslations('Tasks.settings');
  const canEdit = useCan('edit-settings');
  const [types, setTypes] = useState<TaskType[] | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    loadTaskTypes(true)
      .then(setTypes)
      .catch((err: Error) => toast.error(err.message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const patch = (id: string, body: Partial<TaskType>) => run(() => api(`/api/tasks/types/${id}`, { method: 'PATCH', body: JSON.stringify(body) }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!types ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : (
          <ul className="divide-y divide-border">
            {types.map((ty) => (
              <li key={ty.id} className="flex items-center gap-2 py-2">
                <select
                  aria-label={t('color')}
                  disabled={!canEdit || busy}
                  value={ty.color}
                  onChange={(e) => void patch(ty.id, { color: e.target.value })}
                  className="h-8 w-10 shrink-0 cursor-pointer appearance-none rounded-md border border-input text-transparent"
                  style={{ background: ty.color }}
                >
                  {[...new Set([ty.color, ...COLORS])].map((c) => (
                    <option key={c} value={c} style={{ background: c, color: '#fff' }}>
                      {c}
                    </option>
                  ))}
                </select>
                <Input
                  className="h-8"
                  defaultValue={ty.name}
                  maxLength={60}
                  disabled={!canEdit || busy}
                  aria-label={t('name')}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== ty.name) void patch(ty.id, { name: v });
                  }}
                />
                {ty.system_key ? (
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground" title={t('followUpHint')}>
                    <Lock className="size-3.5" /> {t('followUp')}
                  </span>
                ) : (
                  <>
                    <Switch aria-label={t('enabled')} checked={ty.enabled} disabled={!canEdit || busy} onCheckedChange={(v) => void patch(ty.id, { enabled: v })} />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0"
                      aria-label={t('delete')}
                      disabled={!canEdit || busy}
                      onClick={() => {
                        if (window.confirm(t('confirmDelete', { name: ty.name }))) void run(() => api(`/api/tasks/types/${ty.id}`, { method: 'DELETE' }));
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const n = name.trim();
              if (!n) return;
              void run(async () => {
                await api('/api/tasks/types', { method: 'POST', body: JSON.stringify({ name: n, color: COLORS[(types?.length ?? 0) % COLORS.length] }) });
                setName('');
              });
            }}
          >
            <Input className="h-9" value={name} maxLength={60} placeholder={t('newPlaceholder')} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" size="sm" disabled={busy || !name.trim()}>
              <Plus className="size-4" /> {t('add')}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
