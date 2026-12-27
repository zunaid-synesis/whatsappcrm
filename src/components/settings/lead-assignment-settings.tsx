'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { useCan } from '@/hooks/use-can';
import { api, type Member } from '@/components/leads/shared';
import type { LeadSettings } from '@/lib/leads/core';

interface Data {
  settings: LeadSettings & { last: string | null };
  members: Member[];
}

/** Settings → Lead sources: new chats as leads, and round-robin assignment. */
export function LeadAssignmentSettings() {
  const t = useTranslations('LeadSources.auto');
  const canEdit = useCan('edit-settings');
  const [data, setData] = useState<Data | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api<Data>('/api/leads/settings', { cache: 'no-store' })
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (patch: Partial<LeadSettings>, done?: string) => {
    if (!data) return;
    setData({ ...data, settings: { ...data.settings, ...patch } });
    setSaving(true);
    try {
      setData(await api<Data>('/api/leads/settings', { method: 'PATCH', body: JSON.stringify(patch) }));
      if (done) toast.success(done);
    } catch (err) {
      toast.error((err as Error).message);
      load();
    } finally {
      setSaving(false);
    }
  };

  if (!data) {
    return (
      <Card>
        <CardContent className="flex justify-center py-8">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  const { settings, members } = data;
  const chosen = new Set(settings.lead_round_robin_members);
  const everyone = chosen.size === 0;
  const inRotation = everyone ? members : members.filter((m) => chosen.has(m.user_id));
  const lastName = members.find((m) => m.user_id === settings.last)?.full_name;

  const toggleMember = (id: string, on: boolean) => {
    const base = everyone ? members.map((m) => m.user_id) : [...chosen];
    const next = on ? [...new Set([...base, id])] : base.filter((x) => x !== id);
    if (!next.length) {
      toast.error(t('needOne'));
      return;
    }
    // Everyone picked = "everyone", so people who join later are included.
    void save({ lead_round_robin_members: next.length === members.length ? [] : next });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <CardDescription>{t('desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <label className="flex items-start justify-between gap-4">
          <span className="min-w-0">
            <span className="block text-sm font-medium">{t('chatsTitle')}</span>
            <span className="block text-xs text-muted-foreground">{t('chatsDesc')}</span>
          </span>
          <Switch
            checked={settings.leads_from_chats}
            disabled={!canEdit || saving}
            onCheckedChange={(v) => void save({ leads_from_chats: v }, v ? t('chatsOn') : t('chatsOff'))}
          />
        </label>

        <div className="space-y-3 border-t pt-5">
          <label className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block text-sm font-medium">{t('rrTitle')}</span>
              <span className="block text-xs text-muted-foreground">{t('rrDesc')}</span>
            </span>
            <Switch
              checked={settings.lead_round_robin}
              disabled={!canEdit || saving}
              onCheckedChange={(v) => void save({ lead_round_robin: v }, v ? t('rrOn') : t('rrOff'))}
            />
          </label>

          {settings.lead_round_robin && (
            <div className="rounded-md border p-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                {t('rrWho', { count: inRotation.length })}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {members.map((m) => (
                  <label key={m.user_id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={everyone || chosen.has(m.user_id)}
                      disabled={!canEdit || saving}
                      onCheckedChange={(v) => toggleMember(m.user_id, v === true)}
                    />
                    <span className="truncate">{m.full_name || t('noName')}</span>
                  </label>
                ))}
              </div>
              {lastName && <p className="mt-3 text-xs text-muted-foreground">{t('rrLast', { name: lastName })}</p>}
            </div>
          )}
        </div>

        {!canEdit && <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>}
      </CardContent>
    </Card>
  );
}
