'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Mail, RefreshCw, Search, Settings2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { formatDistanceToNow } from 'date-fns';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/components/leads/shared';
import { BulkEmailDialog } from '@/components/bulk-email/bulk-email-dialog';
import { useCan } from '@/hooks/use-can';
import { usePermissions } from '@/hooks/use-permissions';
import { getDateLocale } from '@/i18n/date-locale';
import type { AppUserRow, LeadBrief } from '@/lib/app-users/list';
import { cn } from '@/lib/utils';
import { AppUserPanel } from './app-user-panel';

type Row = AppUserRow & { lead: LeadBrief | null };
interface ListData {
  users: Row[];
  total: number;
  page: number;
  pageSize: number;
  stats: { all: number; new7: number; linked: number };
  sources: { kind: string; enabled: boolean; last: { at: string; users: number; events: number; error?: string | null } | null }[];
}
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

/** Every account created in your app (Mixpanel or your database), with a side panel of their activity. */
export function AppUsersView() {
  const t = useTranslations('AppUsers');
  const dateLocale = getDateLocale(useLocale());
  const isAdmin = useCan('edit-settings');
  const { can, loaded } = usePermissions();
  const allowed = can('app_users.view');
  const [q, setQ] = useState('');
  const [source, setSource] = useState('');
  const [linked, setLinked] = useState('');
  const [signed, setSigned] = useState('');
  const [active, setActive] = useState('');
  const [sort, setSort] = useState('last_seen');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ key: string; list: ListData } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [emailing, setEmailing] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const params = new URLSearchParams({ q, source, linked, signed, active, sort, page: String(page) });
  for (const k of [...params.keys()]) if (!params.get(k)) params.delete(k);
  const key = params.toString();

  const load = useCallback(() => {
    if (!allowed) return;
    api<ListData>(`/api/app-users?${key}`, { cache: 'no-store' })
      .then((list) => setData({ key, list }))
      .catch((err: Error) => toast.error(err.message));
  }, [key, allowed]);
  useEffect(() => {
    const id = setTimeout(load, q ? 250 : 0);
    return () => clearTimeout(id);
  }, [load, q]);

  if (loaded && !allowed) return <p className="p-6 text-sm text-muted-foreground">{t('noAccess')}</p>;

  const list = data?.list ?? null;
  const stale = data?.key !== key;
  const setFilter = (fn: (v: string) => void) => (v: string) => {
    fn(v);
    setPage(0);
  };
  const pickedRows = list ? list.users.filter((u) => picked.has(u.id)) : [];
  const leadIds = [...new Set(pickedRows.map((u) => u.lead_id).filter((x): x is string => !!x))];
  const syncNow = async () => {
    setSyncing(true);
    try {
      await api('/api/app-users/sync', { method: 'POST' });
      toast.success(t('syncStarted'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };
  const ago = (iso: string | null) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true, locale: dateLocale }) : '–');
  const lastSync = list?.sources.map((s) => s.last).filter(Boolean).sort((a, b) => (b!.at > a!.at ? 1 : -1))[0] ?? null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Smartphone className="size-5" /> {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t('subtitle')}
            {lastSync && ` · ${lastSync.error ? t('syncError', { error: lastSync.error }) : t('lastSync', { ago: ago(lastSync.at) })}`}
          </p>
        </div>
        {isAdmin && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={syncing} onClick={() => void syncNow()}>
              {syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t('syncNow')}
            </Button>
            <Link href="/settings?tab=data-sources" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <Settings2 className="size-4" /> {t('settings')}
            </Link>
          </div>
        )}
      </div>

      {list && (
        <div className="grid grid-cols-3 gap-2">
          <Stat label={t('statAll')} value={list.stats.all} />
          <Stat label={t('statNew7')} value={list.stats.new7} />
          <Stat label={t('statLinked')} value={list.stats.linked} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="h-9 w-64 pl-8" value={q} placeholder={t('search')} aria-label={t('search')} onChange={(e) => setFilter(setQ)(e.target.value)} />
        </div>
        <select className={selectCls} aria-label={t('signedUp')} value={signed} onChange={(e) => setFilter(setSigned)(e.target.value)}>
          <option value="">{t('signedAny')}</option>
          {[1, 7, 30, 90].map((d) => (
            <option key={d} value={d}>
              {t('signedWithin', { count: d })}
            </option>
          ))}
        </select>
        <select className={selectCls} aria-label={t('activity')} value={active} onChange={(e) => setFilter(setActive)(e.target.value)}>
          <option value="">{t('activeAny')}</option>
          {[1, 7, 30].map((d) => (
            <option key={d} value={d}>
              {t('activeWithin', { count: d })}
            </option>
          ))}
        </select>
        <select className={selectCls} aria-label={t('leadFilter')} value={linked} onChange={(e) => setFilter(setLinked)(e.target.value)}>
          <option value="">{t('linkedAny')}</option>
          <option value="yes">{t('linkedYes')}</option>
          <option value="no">{t('linkedNo')}</option>
        </select>
        {list && list.sources.length > 1 && (
          <select className={selectCls} aria-label={t('source')} value={source} onChange={(e) => setFilter(setSource)(e.target.value)}>
            <option value="">{t('sourceAny')}</option>
            <option value="mixpanel">Mixpanel</option>
            <option value="database">{t('sourceDatabase')}</option>
          </select>
        )}
        <select className={cn(selectCls, 'ml-auto')} aria-label={t('sortBy')} value={sort} onChange={(e) => setFilter(setSort)(e.target.value)}>
          <option value="last_seen">{t('sortLastSeen')}</option>
          <option value="signed_up">{t('sortSignedUp')}</option>
          <option value="name">{t('sortName')}</option>
        </select>
      </div>

      {picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
          <span>{t('picked', { count: picked.size })}</span>
          {can('email.bulk') && (
            <Button size="sm" variant="outline" disabled={!leadIds.length} onClick={() => setEmailing(true)}>
              <Mail className="size-4" /> {t('emailPicked', { count: leadIds.length })}
            </Button>
          )}
          {leadIds.length < pickedRows.length && <span className="text-xs text-muted-foreground">{t('notLeadsSkipped', { count: pickedRows.length - leadIds.length })}</span>}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setPicked(new Set())}>
            {t('clear')}
          </Button>
        </div>
      )}

      {!list ? (
        <Loader2 className="mx-auto mt-6 size-5 animate-spin text-muted-foreground" />
      ) : list.stats.all === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {t('empty')}{' '}
          {isAdmin && (
            <Link href="/settings?tab=data-sources" className="text-primary hover:underline">
              {t('setUp')}
            </Link>
          )}
        </div>
      ) : (
        <div className={cn('overflow-x-auto rounded-xl border border-border bg-card', stale && 'opacity-60')}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={t('pickAll')}
                    checked={list.users.length > 0 && list.users.every((u) => picked.has(u.id))}
                    onChange={(e) => setPicked(e.target.checked ? new Set([...picked, ...list.users.map((u) => u.id)]) : new Set([...picked].filter((id) => !list.users.some((u) => u.id === id))))}
                  />
                </th>
                <th className="px-3 py-2">{t('colName')}</th>
                <th className="px-3 py-2">{t('colContact')}</th>
                <th className="px-3 py-2">{t('colSignedUp')}</th>
                <th className="px-3 py-2">{t('colLastSeen')}</th>
                <th className="px-3 py-2">{t('colLead')}</th>
              </tr>
            </thead>
            <tbody>
              {list.users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                    {t('noMatch')}
                  </td>
                </tr>
              ) : (
                list.users.map((u) => (
                  <tr key={u.id} className={cn('cursor-pointer border-b border-border last:border-0 hover:bg-muted/40', openId === u.id && 'bg-primary/5')} onClick={() => setOpenId(u.id)}>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={t('pick', { name: u.name ?? u.email ?? u.external_id })}
                        checked={picked.has(u.id)}
                        onChange={(e) => {
                          const next = new Set(picked);
                          if (e.target.checked) next.add(u.id);
                          else next.delete(u.id);
                          setPicked(next);
                        }}
                      />
                    </td>
                    <td className="max-w-48 truncate px-3 py-2 font-medium">{u.name || <span className="text-muted-foreground">{u.external_id}</span>}</td>
                    <td className="px-3 py-2">
                      <span className="block max-w-56 truncate">{u.email ?? ''}</span>
                      <span className="block text-xs text-muted-foreground">{u.phone ?? ''}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{ago(u.signed_up_at)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{ago(u.last_seen_at)}</td>
                    <td className="px-3 py-2">
                      {u.lead ? (
                        <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800 dark:bg-green-950 dark:text-green-300">
                          {[u.lead.stage, u.lead.owner_name].filter(Boolean).join(' · ') || t('lead')}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('notLead')}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {list && list.total > list.pageSize && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">{t('showing', { from: page * list.pageSize + 1, to: Math.min(list.total, (page + 1) * list.pageSize), total: list.total })}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              {t('prev')}
            </Button>
            <Button variant="outline" size="sm" disabled={(page + 1) * list.pageSize >= list.total} onClick={() => setPage((p) => p + 1)}>
              {t('next')}
            </Button>
          </div>
        </div>
      )}

      <AppUserPanel id={openId} onClose={() => setOpenId(null)} onChanged={load} />
      <BulkEmailDialog open={emailing} onOpenChange={setEmailing} ids={leadIds} count={leadIds.length} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
}
