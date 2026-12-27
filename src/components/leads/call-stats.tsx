'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import type { AgentStats } from '@/lib/calls/core';
import { api, memberName, type Member } from './shared';

/** Calls made, connected and interested per agent. */
export function CallStatsPanel({ members, me }: { members: Member[]; me: string | null }) {
  const t = useTranslations('Calls');
  const tl = useTranslations('Leads');
  const [days, setDays] = useState(1);
  const [rows, setRows] = useState<AgentStats[] | null>(null);

  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    let alive = true;
    api<{ agents: AgentStats[] }>(`/api/calls/stats?days=${days}&tz=${encodeURIComponent(tz)}`)
      .then((d) => alive && setRows(d.agents))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [days]);

  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');

  return (
    <div className="mb-3 rounded-xl border border-border bg-card p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">{t('statsTitle')}</p>
        <div className="ml-auto flex rounded-md border border-border p-0.5 text-xs">
          {[1, 7, 30].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => {
                setRows(null);
                setDays(d);
              }}
              className={cn('rounded px-2 py-0.5', days === d ? 'bg-secondary font-medium' : 'text-muted-foreground hover:text-foreground')}
            >
              {t(d === 1 ? 'statsToday' : d === 7 ? 'stats7' : 'stats30')}
            </button>
          ))}
        </div>
      </div>
      {rows === null ? (
        <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('statsEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">{t('statsAgent')}</th>
                <th className="py-1 pr-3 text-right font-medium">{t('statsCalls')}</th>
                <th className="py-1 pr-3 text-right font-medium">{t('statsConnected')}</th>
                <th className="py-1 pr-3 text-right font-medium">{t('statsPositive')}</th>
                <th className="py-1 text-right font-medium">{t('statsUnlogged')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.user_id} className="border-t border-border/60">
                  <td className="py-1.5 pr-3">{r.user_id === me ? tl('you') : (memberName(members, r.user_id) ?? tl('teammate'))}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{r.calls}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">
                    {r.connected} <span className="text-xs text-muted-foreground">({pct(r.connected, r.calls)})</span>
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums text-emerald-600">
                    {r.positive} <span className="text-xs text-muted-foreground">({pct(r.positive, r.calls)})</span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums text-muted-foreground">{r.unlogged}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
