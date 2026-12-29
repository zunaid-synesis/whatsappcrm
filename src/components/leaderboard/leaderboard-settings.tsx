'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/components/leads/shared';
import { METRICS, PERIODS, TARGET_METRICS, type Incentive, type Metric, type Period, type Target, type TargetMetric } from '@/lib/leaderboard/core';

const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

/** CC13: admins set targets and incentive rules shown on the board. */
export function LeaderboardSettings({ open, onOpenChange, agents, targets, onChanged }: { open: boolean; onOpenChange: (o: boolean) => void; agents: { id: string; name: string }[]; targets: Target[]; onChanged: () => void }) {
  const t = useTranslations('Leaderboard');
  const [incentives, setIncentives] = useState<Incentive[] | null>(null);
  const [tMetric, setTMetric] = useState<TargetMetric>('won');
  const [tPeriod, setTPeriod] = useState<Period>('month');
  const [tUser, setTUser] = useState('');
  const [tValue, setTValue] = useState('');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [iMetric, setIMetric] = useState<Metric | ''>('');
  const [iPeriod, setIPeriod] = useState<Period | ''>('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    api<{ incentives: Incentive[] }>('/api/leaderboard/incentives', { cache: 'no-store' })
      .then((r) => setIncentives(r.incentives))
      .catch((err: Error) => toast.error(err.message));
  }, [open]);

  const run = async (k: string, fn: () => Promise<void>) => {
    setBusy(k);
    try {
      await fn();
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const nameOf = (id: string | null) => (id ? agents.find((a) => a.id === id)?.name ?? t('teammate') : t('everyone'));
  const reloadIncentives = async () => setIncentives((await api<{ incentives: Incentive[] }>('/api/leaderboard/incentives', { cache: 'no-store' })).incentives);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('manage')}</DialogTitle>
          <DialogDescription>{t('manageDesc')}</DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t('targets')}</h3>
          {targets.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noTargets')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {targets.map((x) => (
                <li key={x.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="flex-1">
                    {t('targetLine', { metric: t(`metric.${x.metric}`), period: t(`period.${x.period}`), who: nameOf(x.user_id), target: String(x.target) })}
                  </span>
                  <Button variant="ghost" size="icon" className="size-8" aria-label={t('remove')} onClick={() => void run(`t-${x.id}`, async () => void (await api(`/api/leaderboard/targets/${x.id}`, { method: 'DELETE' })))}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select className={selectCls} aria-label={t('metricLabel')} value={tMetric} onChange={(e) => setTMetric(e.target.value as TargetMetric)}>
              {TARGET_METRICS.map((m) => (
                <option key={m} value={m}>
                  {t(`metric.${m}`)}
                </option>
              ))}
            </select>
            <select className={selectCls} aria-label={t('periodLabel')} value={tPeriod} onChange={(e) => setTPeriod(e.target.value as Period)}>
              {PERIODS.map((p) => (
                <option key={p} value={p}>
                  {t(`period.${p}`)}
                </option>
              ))}
            </select>
            <select className={selectCls} aria-label={t('whoLabel')} value={tUser} onChange={(e) => setTUser(e.target.value)}>
              <option value="">{t('everyoneEach')}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <Input type="number" min={1} step={tMetric === 'value' ? '0.01' : '1'} className="h-9 w-28" aria-label={t('targetLabel')} placeholder={t('targetLabel')} value={tValue} onChange={(e) => setTValue(e.target.value)} />
            <Button
              size="sm"
              disabled={!tValue || busy === 'target'}
              onClick={() =>
                void run('target', async () => {
                  await api('/api/leaderboard/targets', { method: 'PUT', body: JSON.stringify({ metric: tMetric, period: tPeriod, user_id: tUser || null, target: Number(tValue) }) });
                  setTValue('');
                })
              }
            >
              {busy === 'target' ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t('setTarget')}
            </Button>
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">{t('incentives')}</h3>
          <p className="text-xs text-muted-foreground">{t('incentivesHint')}</p>
          {incentives === null ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : incentives.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noIncentives')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {incentives.map((i) => (
                <li key={i.id} className="flex items-start gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{i.title}</p>
                    {i.description && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{i.description}</p>}
                  </div>
                  <label className="flex items-center gap-1 text-xs">
                    <input
                      type="checkbox"
                      checked={i.active}
                      onChange={(e) =>
                        void run(`a-${i.id}`, async () => {
                          await api(`/api/leaderboard/incentives/${i.id}`, { method: 'PATCH', body: JSON.stringify({ ...i, active: e.target.checked }) });
                          await reloadIncentives();
                        })
                      }
                    />
                    {t('shown')}
                  </label>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={t('remove')}
                    onClick={() =>
                      void run(`d-${i.id}`, async () => {
                        if (!window.confirm(t('confirmRemove', { title: i.title }))) return;
                        await api(`/api/leaderboard/incentives/${i.id}`, { method: 'DELETE' });
                        await reloadIncentives();
                      })
                    }
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-2 rounded-md border border-dashed border-border p-3">
            <Input value={title} maxLength={120} placeholder={t('incentiveTitle')} aria-label={t('incentiveTitle')} onChange={(e) => setTitle(e.target.value)} />
            <Textarea rows={2} value={desc} maxLength={1000} placeholder={t('incentiveDesc')} aria-label={t('incentiveDesc')} onChange={(e) => setDesc(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <select className={selectCls} aria-label={t('metricLabel')} value={iMetric} onChange={(e) => setIMetric(e.target.value as Metric | '')}>
                <option value="">{t('anyMetric')}</option>
                {METRICS.map((m) => (
                  <option key={m} value={m}>
                    {t(`metric.${m}`)}
                  </option>
                ))}
              </select>
              <select className={selectCls} aria-label={t('periodLabel')} value={iPeriod} onChange={(e) => setIPeriod(e.target.value as Period | '')}>
                <option value="">{t('anyPeriod')}</option>
                {PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {t(`period.${p}`)}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                className="ml-auto"
                disabled={!title.trim() || busy === 'incentive'}
                onClick={() =>
                  void run('incentive', async () => {
                    await api('/api/leaderboard/incentives', { method: 'POST', body: JSON.stringify({ title, description: desc, metric: iMetric || null, period: iPeriod || null }) });
                    setTitle('');
                    setDesc('');
                    await reloadIncentives();
                  })
                }
              >
                {busy === 'incentive' ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t('addIncentive')}
              </Button>
            </div>
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
