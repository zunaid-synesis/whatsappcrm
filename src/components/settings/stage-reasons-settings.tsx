'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useCan } from '@/hooks/use-can';
import { SELECT, api, fetchStages, type StageWithCount } from '@/components/leads/shared';
import { resetStageReasons } from '@/components/leads/stage-reason';
import type { StageReason } from '@/lib/leads/reasons';

/** Settings → Lead sources: the reasons asked for when a lead changes stage (CC3). */
export function StageReasonsSettings() {
  const t = useTranslations('Leads.reasons.settings');
  const canEdit = useCan('edit-settings');
  const [reasons, setReasons] = useState<StageReason[] | null>(null);
  const [required, setRequired] = useState(false);
  const [stages, setStages] = useState<StageWithCount[]>([]);
  const [label, setLabel] = useState('');
  const [stageId, setStageId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ reasons: StageReason[]; required: boolean }>('/api/leads/reasons', { cache: 'no-store' })
      .then((d) => {
        setReasons(d.reasons);
        setRequired(d.required);
      })
      .catch((err: Error) => toast.error(err.message));
  }, []);

  useEffect(() => {
    load();
    fetchStages().then(setStages).catch(() => undefined);
  }, [load]);

  const changed = () => {
    resetStageReasons();
    load();
  };

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      changed();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const add = () =>
    run(async () => {
      await api('/api/leads/reasons', { method: 'POST', body: JSON.stringify({ label, stage_id: stageId || null }) });
      setLabel('');
    });

  const groups: { id: string | null; name: string }[] = [{ id: null, name: t('allStages') }, ...stages.map((s) => ({ id: s.id, name: s.name }))];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <CardDescription>{t('desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!reasons ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">{t('required')}</span>
                <span className="block text-xs text-muted-foreground">{t('requiredHint')}</span>
              </span>
              <Switch
                checked={required}
                disabled={!canEdit || busy}
                onCheckedChange={(v) => run(() => api('/api/leads/reasons', { method: 'PATCH', body: JSON.stringify({ required: v }) }))}
              />
            </label>

            {groups.map((g) => {
              const items = reasons.filter((r) => r.stage_id === g.id);
              if (!items.length) return null;
              return (
                <div key={g.id ?? 'all'} className="space-y-1.5">
                  <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{g.name}</p>
                  {items.map((r) => (
                    <div key={r.id} className="flex items-center gap-2">
                      <Input
                        className="h-8 flex-1"
                        defaultValue={r.label}
                        disabled={!canEdit || busy}
                        aria-label={t('reason')}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v && v !== r.label) void run(() => api(`/api/leads/reasons/${r.id}`, { method: 'PATCH', body: JSON.stringify({ label: v }) }));
                        }}
                      />
                      <Switch
                        checked={r.enabled}
                        disabled={!canEdit || busy}
                        aria-label={t('enabled')}
                        onCheckedChange={(v) => run(() => api(`/api/leads/reasons/${r.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: v }) }))}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8"
                        disabled={!canEdit || busy}
                        aria-label={t('delete')}
                        onClick={() => run(() => api(`/api/leads/reasons/${r.id}`, { method: 'DELETE' }))}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  ))}
                </div>
              );
            })}
            {!reasons.length && <p className="text-sm text-muted-foreground">{t('empty')}</p>}

            {canEdit && (
              <form
                className="flex flex-wrap gap-2 border-t border-border pt-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (label.trim()) void add();
                }}
              >
                <Input className="h-9 min-w-48 flex-1" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('placeholder')} maxLength={120} />
                <select className={`${SELECT} w-48`} value={stageId} onChange={(e) => setStageId(e.target.value)} aria-label={t('forStage')}>
                  <option value="">{t('allStages')}</option>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t('onlyStage', { stage: s.name })}
                    </option>
                  ))}
                </select>
                <Button type="submit" size="sm" className="h-9" disabled={busy || !label.trim()}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t('add')}
                </Button>
              </form>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
