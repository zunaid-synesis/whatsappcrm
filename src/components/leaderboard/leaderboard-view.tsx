'use client';

import { useCallback, useEffect, useState } from 'react';
import { Gift, Loader2, Medal, Settings2, Trophy } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { api } from '@/components/leads/shared';
import { useCan } from '@/hooks/use-can';
import { usePermissions } from '@/hooks/use-permissions';
import { getDateLocale } from '@/i18n/date-locale';
import { formatCurrency } from '@/lib/currency';
import { METRICS, PERIODS, TARGET_METRICS, targetFor, type Metric, type Period, type TargetMetric } from '@/lib/leaderboard/core';
import type { Board } from '@/lib/leaderboard/server';
import { cn } from '@/lib/utils';
import { LeaderboardSettings } from './leaderboard-settings';

type Data = Board & { me: string };
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const MEDAL = ['text-amber-500', 'text-slate-400', 'text-orange-700'];

/** CC13: team leaderboard with targets and incentives. */
export function LeaderboardView() {
  const t = useTranslations('Leaderboard');
  const dateLocale = getDateLocale(useLocale());
  const isAdmin = useCan('edit-settings');
  const { can, loaded } = usePermissions();
  const allowed = can('leaderboard.view');
  const [period, setPeriod] = useState<Period>('month');
  const [metric, setMetric] = useState<Metric>('won');
  const [data, setData] = useState<{ key: string; board: Data } | null>(null);
  const [settings, setSettings] = useState(false);
  const key = `${period}:${metric}`;

  const load = useCallback(() => {
    if (!allowed) return;
    const k = `${period}:${metric}`;
    api<Data>(`/api/leaderboard?period=${period}&metric=${metric}&tz=${encodeURIComponent(tz())}`, { cache: 'no-store' })
      .then((board) => setData({ key: k, board }))
      .catch((err: Error) => toast.error(err.message));
  }, [period, metric, allowed]);
  useEffect(load, [load]);

  const board = data?.key === key ? data.board : null;
  const show = (m: Metric, v: number | null): string => {
    if (v === null) return '–';
    if (m === 'value') return formatCurrency(v, board?.currency);
    if (m === 'win_rate') return `${Math.round(v * 100)}%`;
    return String(v);
  };
  const me = board?.rows.find((r) => r.user_id === board.me) ?? null;
  const myTargets = board && me ? TARGET_METRICS.map((m) => ({ m, target: targetFor(board.targets, m, period, me.user_id), done: me[m] })).filter((x) => x.target !== null) : [];

  if (loaded && !allowed) return <p className="p-6 text-sm text-muted-foreground">{t('noAccess')}</p>;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Trophy className="size-5" /> {t('title')}
          </h1>
          {board && (
            <p className="text-sm text-muted-foreground">
              {board.from === board.to
                ? format(new Date(`${board.from}T12:00:00`), 'PPP', { locale: dateLocale })
                : `${format(new Date(`${board.from}T12:00:00`), 'PP', { locale: dateLocale })} – ${format(new Date(`${board.to}T12:00:00`), 'PP', { locale: dateLocale })}`}
            </p>
          )}
        </div>
        {isAdmin && (
          <Button variant="outline" size="sm" onClick={() => setSettings(true)}>
            <Settings2 className="size-4" /> {t('manage')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="inline-flex rounded-lg border border-border p-0.5">
          {PERIODS.map((p) => (
            <button key={p} role="tab" aria-selected={period === p} onClick={() => setPeriod(p)} className={cn('rounded-md px-3 py-1 text-sm', period === p ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {t(`period.${p}`)}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          {t('rankBy')}
          <select className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
            {METRICS.map((m) => (
              <option key={m} value={m}>
                {t(`metric.${m}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {board && board.incentives.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {board.incentives.map((i) => (
            <div key={i.id} className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/40">
              <Gift className="mt-0.5 size-5 shrink-0 text-amber-600" />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{i.title}</p>
                {i.description && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{i.description}</p>}
                {(i.metric || i.period) && <p className="mt-1 text-xs text-muted-foreground">{[i.metric && t(`metric.${i.metric}`), i.period && t(`period.${i.period}`)].filter(Boolean).join(' · ')}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {myTargets.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-3">
          <h2 className="mb-2 text-sm font-semibold">{t('myTargets')}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {myTargets.map(({ m, target, done }) => {
              const pct = Math.min(100, Math.round((done / (target as number)) * 100));
              return (
                <div key={m}>
                  <div className="flex justify-between text-xs">
                    <span>{t(`metric.${m}`)}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {show(m, done)} / {show(m, target)}
                    </span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t(`metric.${m}`)}>
                    <div className={cn('h-full rounded-full', pct >= 100 ? 'bg-green-500' : 'bg-primary')} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {!board ? (
        <Loader2 className="mx-auto mt-6 size-5 animate-spin text-muted-foreground" />
      ) : board.rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{t('noAgents')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="w-12 px-3 py-2">#</th>
                <th className="px-3 py-2">{t('agent')}</th>
                {METRICS.map((m) => (
                  <th key={m} className={cn('px-3 py-2 text-right', m === metric && 'text-foreground')}>
                    {t(`metric.${m}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {board.rows.map((r) => {
                const isMe = r.user_id === board.me;
                return (
                  <tr key={r.user_id} className={cn('border-b border-border last:border-0', isMe && 'bg-primary/5')}>
                    <td className="px-3 py-2 tabular-nums">{r.rank <= 3 && metricValueOf(r, metric) > 0 ? <Medal className={cn('size-4', MEDAL[r.rank - 1])} aria-label={String(r.rank)} /> : r.rank}</td>
                    <td className="px-3 py-2 font-medium">
                      {r.name}
                      {isMe && <span className="ml-2 text-xs text-muted-foreground">{t('you')}</span>}
                    </td>
                    {METRICS.map((m) => {
                      const tgt = m === 'win_rate' ? null : targetFor(board.targets, m as TargetMetric, period, r.user_id);
                      const v = m === 'win_rate' ? r.win_rate : r[m];
                      const hit = tgt !== null && (v ?? 0) >= tgt;
                      return (
                        <td key={m} className={cn('px-3 py-2 text-right tabular-nums', m === metric && 'font-semibold', hit && 'text-green-600 dark:text-green-400')} title={tgt !== null ? t('targetTip', { target: show(m, tgt) }) : undefined}>
                          {show(m, v)}
                          {m === 'value' && r.other_currency > 0 && <span className="ml-1 text-xs font-normal text-muted-foreground">+{r.other_currency}</span>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('howCounted', { currency: board?.currency ?? '' })}</p>

      {isAdmin && board && <LeaderboardSettings open={settings} onOpenChange={setSettings} agents={board.rows.map((r) => ({ id: r.user_id, name: r.name }))} targets={board.targets} onChanged={load} />}
    </div>
  );
}

function metricValueOf(r: Board['rows'][number], m: Metric): number {
  return m === 'win_rate' ? r.win_rate ?? 0 : r[m];
}
