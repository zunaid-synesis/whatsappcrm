'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Loader2, Mail, Search, UserPlus, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/components/leads/shared';
import { AppUserPanel } from '@/components/app-users/app-user-panel';
import { BulkEmailDialog } from '@/components/bulk-email/bulk-email-dialog';
import { usePermissions } from '@/hooks/use-permissions';
import type { AppUserFilter } from '@/lib/app-users/audience';
import { useCan } from '@/hooks/use-can';
import { addDays, dayIn } from '@/lib/accounts-created/core';
import type { AppUserRow } from '@/lib/app-users/list';
import { cn } from '@/lib/utils';

type Row = AppUserRow & { lead_name: string | null };
interface Data {
  from: string;
  to: string;
  total: number;
  page: number;
  pageSize: number;
  days: { day: string; count: number }[];
  undated: number;
  sources: string[];
  users: Row[];
}

const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const RANGES = [
  { key: 'today', days: 1 },
  { key: '7', days: 7 },
  { key: '30', days: 30 },
  { key: '90', days: 90 },
  { key: '365', days: 365 },
] as const;

/** Accounts created in your app, by sign-up date, from Mixpanel, your database or any other App users source. */
export function AccountsCreatedView() {
  const t = useTranslations('AccountsCreated');
  const tApp = useTranslations('AppUsers');
  const locale = useLocale();
  const isAdmin = useCan('edit-settings');
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const today = useMemo(() => dayIn(Date.now(), tz), [tz]);
  const [range, setRange] = useState<string>('30');
  const [from, setFrom] = useState(() => addDays(today, -29));
  const [to, setTo] = useState(today);
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ key: string; d: Data } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [emailing, setEmailing] = useState<'picked' | 'all' | null>(null);
  const canBulk = usePermissions().can('email.bulk');

  const params = new URLSearchParams({ from, to, tz, source, q, page: String(page) });
  for (const k of [...params.keys()]) if (!params.get(k)) params.delete(k);
  const key = params.toString();

  // The same people as this view, for "Email everyone here".
  const viewFilter: AppUserFilter = { signed_from: from, signed_to: to, ...(source ? { source: source as 'mixpanel' | 'database' } : {}), ...(q.trim() ? { q: q.trim() } : {}) };

  const load = useCallback(() => {
    api<Data>(`/api/accounts-created?${key}`, { cache: 'no-store' })
      .then((d) => setData({ key, d }))
      .catch((err: Error) => toast.error(err.message));
  }, [key]);
  useEffect(() => {
    const id = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, q]);

  const pickRange = (k: string) => {
    setRange(k);
    const r = RANGES.find((x) => x.key === k);
    if (r) {
      setTo(today);
      setFrom(addDays(today, -(r.days - 1)));
    }
    setPage(0);
  };
  const setDay = (which: 'from' | 'to', v: string) => {
    if (!v) return;
    setRange('custom');
    (which === 'from' ? setFrom : setTo)(v);
    setPage(0);
  };

  const d = data?.d ?? null;
  const stale = data?.key !== key;
  const max = Math.max(1, ...(d?.days ?? []).map((x) => x.count));
  const fmtDay = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', ...opts });
  const fmtTime = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const todayCount = d?.days.find((x) => x.day === today)?.count ?? 0;
  const busiest = d?.days.reduce<{ day: string; count: number } | null>((b, x) => (x.count > (b?.count ?? 0) ? x : b), null) ?? null;
  const perDay = d && d.days.length ? (d.total / d.days.length).toFixed(1) : '0';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <UserPlus className="size-5" /> {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {isAdmin && (
          <Link href="/settings?tab=data-sources" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {t('sources')}
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1">
          {RANGES.map((r) => (
            <Button key={r.key} size="sm" variant={range === r.key ? 'default' : 'outline'} onClick={() => pickRange(r.key)}>
              {r.key === 'today' ? t('today') : t('lastDays', { count: r.days })}
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-1 text-sm">
          <span className="text-muted-foreground">{t('from')}</span>
          <input type="date" className={selectCls} value={from} max={to} onChange={(e) => setDay('from', e.target.value)} />
        </label>
        <label className="flex items-center gap-1 text-sm">
          <span className="text-muted-foreground">{t('to')}</span>
          <input type="date" className={selectCls} value={to} min={from} max={today} onChange={(e) => setDay('to', e.target.value)} />
        </label>
        <select aria-label={tApp('source')} className={selectCls} value={source} onChange={(e) => { setSource(e.target.value); setPage(0); }}>
          <option value="">{tApp('sourceAny')}</option>
          <option value="mixpanel">Mixpanel</option>
          <option value="database">{tApp('sourceDatabase')}</option>
        </select>
        <div className="relative min-w-48 flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-8" value={q} placeholder={tApp('search')} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label={t('statRange')} value={d?.total ?? null} />
        <Stat label={t('statToday')} value={d ? todayCount : null} />
        <Stat label={t('statPerDay')} value={d ? perDay : null} />
        <Stat label={t('statBusiest')} value={busiest ? `${busiest.count}` : d ? '0' : null} hint={busiest ? fmtDay(busiest.day, { day: 'numeric', month: 'short' }) : undefined} />
      </div>

      <div className="rounded-lg border border-border p-3">
        <p className="mb-2 text-xs text-muted-foreground">{t('chartTitle')}</p>
        {d ? (
          <div className="flex h-32 items-end gap-px" role="img" aria-label={t('chartTitle')}>
            {d.days.map((x) => (
              <div key={x.day} className="group relative flex h-full flex-1 items-end" title={`${fmtDay(x.day, { day: 'numeric', month: 'short', year: 'numeric' })}: ${x.count}`}>
                <div className={cn('w-full rounded-t-sm bg-primary/70 group-hover:bg-primary', x.count === 0 && 'bg-muted')} style={{ height: `${Math.max(2, (x.count / max) * 100)}%` }} />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex h-32 items-center justify-center"><Loader2 className="size-5 animate-spin text-muted-foreground" /></div>
        )}
        {d && d.days.length > 1 && (
          <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
            <span>{fmtDay(d.days[0].day, { day: 'numeric', month: 'short' })}</span>
            <span>{fmtDay(d.days[d.days.length - 1].day, { day: 'numeric', month: 'short' })}</span>
          </div>
        )}
      </div>

      {canBulk && d && d.total > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {picked.size > 0 && (
            <>
              <span className="text-sm text-muted-foreground">{t('picked', { count: picked.size })}</span>
              <Button size="sm" onClick={() => setEmailing('picked')}>
                <Mail className="size-4" /> {t('emailPicked', { count: picked.size })}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                {tApp('clear')}
              </Button>
            </>
          )}
          <Button size="sm" variant={picked.size ? 'outline' : 'default'} onClick={() => setEmailing('all')}>
            <Mail className="size-4" /> {t('emailAll', { count: d.total })}
          </Button>
          <Link href="/email/automations" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Zap className="size-4" /> {t('automate')}
          </Link>
        </div>
      )}

      {d && !d.sources.length && (
        <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t('noSources')} {isAdmin && <Link href="/settings?tab=data-sources" className="text-primary hover:underline">{tApp('setUp')}</Link>}
        </p>
      )}

      <div className={cn('overflow-x-auto rounded-lg border border-border', stale && 'opacity-60')}>
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              {canBulk && (
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={tApp('pickAll')}
                    checked={!!d?.users.length && d.users.every((u) => picked.has(u.id))}
                    onChange={(e) => setPicked((p) => { const n = new Set(p); for (const u of d?.users ?? []) { if (e.target.checked) n.add(u.id); else n.delete(u.id); } return n; })}
                  />
                </th>
              )}
              <th className="px-3 py-2 font-medium">{tApp('colSignedUp')}</th>
              <th className="px-3 py-2 font-medium">{tApp('colName')}</th>
              <th className="px-3 py-2 font-medium">{tApp('colContact')}</th>
              <th className="px-3 py-2 font-medium">{tApp('source')}</th>
              <th className="px-3 py-2 font-medium">{tApp('colLead')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {d?.users.map((u) => (
              <tr key={u.id} className="cursor-pointer hover:bg-muted/40" onClick={() => setOpenId(u.id)}>
                {canBulk && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={tApp('pick', { name: u.name || u.email || u.external_id })}
                      checked={picked.has(u.id)}
                      onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(u.id); else n.delete(u.id); return n; })}
                    />
                  </td>
                )}
                <td className="whitespace-nowrap px-3 py-2">{u.signed_up_at ? fmtTime(u.signed_up_at) : '—'}</td>
                <td className="px-3 py-2 font-medium">{u.name || u.email || u.external_id}</td>
                <td className="px-3 py-2 text-muted-foreground">
                  <div className="max-w-64 truncate">{u.email || '—'}</div>
                  {u.phone && <div className="text-xs">{u.phone}</div>}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{u.source === 'mixpanel' ? 'Mixpanel' : tApp('sourceDatabase')}</td>
                <td className="px-3 py-2">{u.lead_id ? <span className="text-primary">{u.lead_name || tApp('lead')}</span> : <span className="text-muted-foreground">{tApp('notLead')}</span>}</td>
              </tr>
            ))}
            {d && !d.users.length && (
              <tr>
                <td colSpan={canBulk ? 6 : 5} className="px-3 py-8 text-center text-muted-foreground">{t('empty')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {d && d.total > d.pageSize && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{tApp('showing', { from: d.page * d.pageSize + 1, to: Math.min(d.total, (d.page + 1) * d.pageSize), total: d.total })}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>{tApp('prev')}</Button>
            <Button size="sm" variant="outline" disabled={(page + 1) * d.pageSize >= d.total} onClick={() => setPage(page + 1)}>{tApp('next')}</Button>
          </div>
        </div>
      )}
      {d && d.undated > 0 && <p className="text-xs text-muted-foreground">{t('undated', { count: d.undated })}</p>}

      <AppUserPanel id={openId} onClose={() => setOpenId(null)} onChanged={load} />
      <BulkEmailDialog
        open={emailing !== null}
        onOpenChange={(o) => !o && setEmailing(null)}
        appIds={emailing === 'picked' ? [...picked] : undefined}
        appFilter={emailing === 'all' ? viewFilter : undefined}
        count={emailing === 'picked' ? picked.size : d?.total ?? 0}
      />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number | string | null; hint?: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">{value === null ? '…' : value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
