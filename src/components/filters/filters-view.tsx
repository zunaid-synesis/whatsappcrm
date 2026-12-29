'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Download, ListFilter, Loader2, Mail, PhoneCall, Play, Save, Share2, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { SELECT, api, fetchMembers, memberName, type Member } from '@/components/leads/shared';
import { saveQueue, type QueueItem } from '@/components/leads/call-queue';
import { useAuth } from '@/hooks/use-auth';
import { usePermissions } from '@/hooks/use-permissions';
import { getDateLocale } from '@/i18n/date-locale';
import { EMPTY_DEFINITION, ruleCount, type FilterDefinition, type SavedFilter } from '@/lib/filters/core';
import { cn } from '@/lib/utils';
import { FilterBuilder, type FilterOptions } from './filter-builder';
import { DistributeDialog } from '@/components/distribution/distribute-dialog';
import { BulkEmailDialog } from '@/components/bulk-email/bulk-email-dialog';

interface ResultLead {
  id: string;
  contact_id: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  stage_id: string;
  owner_id: string | null;
  source: string;
  follow_up_at: string | null;
  last_activity_at: string | null;
  created_at: string | null;
}

interface Result {
  leads: ResultLead[];
  total: number;
  scanned: number;
  truncated: boolean;
  next: number | null;
  queue?: QueueItem[];
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const SORTS = ['created', 'activity', 'follow_up', 'name', 'calls', 'last_call'] as const;

/** CC8: the Filters menu. */
export function FiltersView() {
  const t = useTranslations('Filters');
  const router = useRouter();
  const dateLocale = getDateLocale(useLocale());
  const { user } = useAuth();
  const me = user?.id ?? null;
  const { can, loaded } = usePermissions();
  const [options, setOptions] = useState<FilterOptions | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  const [current, setCurrent] = useState<SavedFilter | null>(null);
  const [def, setDef] = useState<FilterDefinition>(EMPTY_DEFINITION);
  const [name, setName] = useState('');
  const [sort, setSort] = useState<(typeof SORTS)[number]>('created');
  const [result, setResult] = useState<Result | null>(null);
  const [ranDef, setRanDef] = useState<FilterDefinition | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [assignTo, setAssignTo] = useState('');
  const [sharing, setSharing] = useState(false);
  const [emailing, setEmailing] = useState(false);

  const allowed = can('leads.filter');
  useEffect(() => {
    if (!allowed) return;
    api<FilterOptions>('/api/filters/options', { cache: 'no-store' })
      .then(setOptions)
      .catch((err: Error) => toast.error(err.message));
    api<{ filters: SavedFilter[] }>('/api/filters/saved', { cache: 'no-store' })
      .then((d) => setSaved(d.filters))
      .catch(() => undefined);
    fetchMembers().then(setMembers).catch(() => undefined);
  }, [allowed]);

  const stageOf = useMemo(() => new Map((options?.stages ?? []).map((s) => [s.id, s])), [options]);

  const run = useCallback(
    async (d: FilterDefinition, offset = 0, by: (typeof SORTS)[number] = sort) => {
      setBusy(offset ? 'more' : 'run');
      try {
        const r = await api<Result>('/api/filters/run', { method: 'POST', body: JSON.stringify({ definition: d, tz: tz(), sort: by, offset }) });
        setResult((prev) => (offset && prev ? { ...r, leads: [...prev.leads, ...r.leads] } : r));
        if (!offset) {
          setRanDef(d);
          setPicked(new Set());
        }
      } catch (err) {
        toast.error((err as Error).message);
      } finally {
        setBusy(null);
      }
    },
    [sort],
  );

  // Picked rows, or everything that matches.
  const target = () => (picked.size ? { ids: [...picked], definition: ranDef ?? def } : { definition: ranDef ?? def });
  const targetCount = picked.size || result?.total || 0;

  const open = (f: SavedFilter) => {
    setCurrent(f);
    setDef(f.definition);
    setName(f.name);
    void run(f.definition);
  };
  const startNew = () => {
    setCurrent(null);
    setDef(EMPTY_DEFINITION);
    setName('');
    setResult(null);
    setRanDef(null);
  };
  const reloadSaved = () =>
    api<{ filters: SavedFilter[] }>('/api/filters/saved', { cache: 'no-store' })
      .then((d) => setSaved(d.filters))
      .catch(() => undefined);

  const save = async (asNew: boolean) => {
    const n = name.trim();
    if (!n) return toast.error(t('nameNeeded'));
    setBusy('save');
    try {
      const body = JSON.stringify({ name: n, definition: def });
      const r = current && !asNew ? await api<{ filter: SavedFilter }>(`/api/filters/saved/${current.id}`, { method: 'PATCH', body }) : await api<{ filter: SavedFilter }>('/api/filters/saved', { method: 'POST', body });
      setCurrent(r.filter);
      toast.success(t('saved'));
      void reloadSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const share = async (on: boolean) => {
    if (!current) return;
    try {
      const r = await api<{ filter: SavedFilter }>(`/api/filters/saved/${current.id}`, { method: 'PATCH', body: JSON.stringify({ shared: on }) });
      setCurrent(r.filter);
      toast.success(on ? t('sharedOn') : t('sharedOff'));
      void reloadSaved();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const remove = async () => {
    if (!current || !window.confirm(t('confirmDelete', { name: current.name }))) return;
    try {
      await api(`/api/filters/saved/${current.id}`, { method: 'DELETE' });
      startNew();
      void reloadSaved();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const callThese = async () => {
    setBusy('call');
    try {
      const r = await api<Result>('/api/filters/run', { method: 'POST', body: JSON.stringify({ ...target(), queue: true, sort, tz: tz() }) });
      const items = r.queue ?? [];
      if (!items.length) return toast.error(t('nobodyToCall'));
      saveQueue({ items, index: 0 });
      router.push(`/leads/${items[0].id}/call`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const assign = async () => {
    if (!assignTo) return;
    const who = assignTo === 'none' ? t('nobody') : assignTo === me ? t('ownerMe') : memberName(members, assignTo) ?? t('teammate');
    if (!window.confirm(t('confirmAssign', { count: targetCount, who }))) return;
    setBusy('assign');
    try {
      const r = await api<{ assigned: number }>('/api/filters/assign', { method: 'POST', body: JSON.stringify({ ...target(), owner: assignTo, tz: tz() }) });
      toast.success(t('assigned', { count: r.assigned }));
      if (ranDef) void run(ranDef);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const exportCsv = async () => {
    setBusy('export');
    try {
      const res = await fetch('/api/filters/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...target(), tz: tz() }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || res.statusText);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (loaded && !allowed) return <p className="p-6 text-sm text-muted-foreground">{t('noAccess')}</p>;
  if (!options) return <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />;

  const mine = saved.filter((f) => f.owner_id === me);
  const shared = saved.filter((f) => f.owner_id !== me);
  const canEditCurrent = !current || current.owner_id === me || (current.shared && options.isAdmin);
  const changed = ranDef !== def;
  const pageIds = result?.leads.map((l) => l.id) ?? [];
  const allPicked = pageIds.length > 0 && pageIds.every((id) => picked.has(id));

  const savedList = (list: SavedFilter[], title: string) =>
    list.length > 0 && (
      <div className="space-y-1">
        <p className="px-2 text-xs font-medium uppercase text-muted-foreground">{title}</p>
        {list.map((f) => (
          <button key={f.id} type="button" onClick={() => open(f)} className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', current?.id === f.id && 'bg-muted font-medium')}>
            <span className="flex-1 truncate">{f.name}</span>
            {f.shared && <Share2 className="size-3.5 text-muted-foreground" aria-label={t('isShared')} />}
          </button>
        ))}
      </div>
    );

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:flex-row lg:p-6">
      <aside className="w-full shrink-0 space-y-3 lg:w-56">
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <ListFilter className="size-5" /> {t('title')}
        </h1>
        <Button variant="outline" size="sm" className="w-full" onClick={startNew}>
          {t('newFilter')}
        </Button>
        {savedList(mine, t('myFilters'))}
        {savedList(shared, t('sharedFilters'))}
        {!saved.length && <p className="px-2 text-xs text-muted-foreground">{t('noSaved')}</p>}
      </aside>

      <div className="min-w-0 flex-1 space-y-4">
        <p className="text-sm text-muted-foreground">{options.all ? t('subtitleAll') : t('subtitleMine')}</p>
        <FilterBuilder value={def} onChange={setDef} options={options} members={members} me={me} />

        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={busy === 'run' || !ruleCount(def)} onClick={() => void run(def)}>
            {busy === 'run' ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />} {t('showLeads')}
          </Button>
          <Input className="h-9 w-52" value={name} maxLength={80} placeholder={t('namePlaceholder')} aria-label={t('filterName')} onChange={(e) => setName(e.target.value)} />
          {current && canEditCurrent && (
            <Button variant="outline" disabled={busy === 'save' || !ruleCount(def)} onClick={() => void save(false)}>
              <Save className="size-4" /> {t('update')}
            </Button>
          )}
          <Button variant="outline" disabled={busy === 'save' || !ruleCount(def)} onClick={() => void save(true)}>
            <Save className="size-4" /> {current ? t('saveAsNew') : t('save')}
          </Button>
          {current && current.owner_id === me && (
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={current.shared} onCheckedChange={(v) => void share(v)} /> {t('shareWithTeam')}
            </label>
          )}
          {current && canEditCurrent && (
            <Button variant="ghost" size="icon" aria-label={t('deleteFilter')} onClick={() => void remove()}>
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>

        {result && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 p-2">
              <span className="px-1 text-sm font-medium">
                {picked.size ? t('pickedCount', { count: picked.size }) : t('matchCount', { count: result.total, scanned: result.scanned })}
              </span>
              {changed && <span className="text-xs text-amber-600 dark:text-amber-400">{t('changedHint')}</span>}
              <span className="flex-1" />
              <select aria-label={t('sortBy')} className={SELECT} value={sort} onChange={(e) => {
                  const by = e.target.value as (typeof SORTS)[number];
                  setSort(by);
                  if (ranDef) void run(ranDef, 0, by);
                }}>
                {SORTS.map((s) => (
                  <option key={s} value={s}>
                    {t(`sort.${s}`)}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="outline" disabled={!targetCount || busy === 'call'} onClick={() => void callThese()}>
                {busy === 'call' ? <Loader2 className="size-4 animate-spin" /> : <PhoneCall className="size-4" />} {t('callThese')}
              </Button>
              {options.canAssign && (
                <span className="flex items-center gap-1">
                  <select aria-label={t('assignTo')} className={SELECT} value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
                    <option value="">{t('assignTo')}</option>
                    {me && <option value={me}>{t('ownerMe')}</option>}
                    {members
                      .filter((m) => m.user_id !== me)
                      .map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.full_name || t('teammate')}
                        </option>
                      ))}
                    <option value="none">{t('nobody')}</option>
                  </select>
                  <Button size="sm" variant="outline" disabled={!assignTo || !targetCount || busy === 'assign'} onClick={() => void assign()}>
                    {busy === 'assign' ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />} {t('assign')}
                  </Button>
                </span>
              )}
              {options.canAssign && (
                <Button size="sm" variant="outline" disabled={!targetCount} onClick={() => setSharing(true)}>
                  <Share2 className="size-4" /> {t('shareOut')}
                </Button>
              )}
              {can('email.bulk') && (
                <Button size="sm" variant="outline" disabled={!targetCount} onClick={() => setEmailing(true)}>
                  <Mail className="size-4" /> {t('emailThem')}
                </Button>
              )}
              {options.canExport && (
                <Button size="sm" variant="outline" disabled={!targetCount || busy === 'export'} onClick={() => void exportCsv()}>
                  {busy === 'export' ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} {t('export')}
                </Button>
              )}
            </div>
            {result.truncated && <p className="text-xs text-amber-600 dark:text-amber-400">{t('truncated', { count: result.scanned })}</p>}

            <div className="overflow-x-auto rounded-xl border border-border">
              {result.leads.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">{t('noMatches')}</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="w-8 px-3 py-2">
                        <input type="checkbox" className="accent-primary" aria-label={t('pickAll')} checked={allPicked} onChange={(e) => setPicked(e.target.checked ? new Set([...picked, ...pageIds]) : new Set([...picked].filter((id) => !pageIds.includes(id))))} />
                      </th>
                      <th className="px-3 py-2 font-medium">{t('col.lead')}</th>
                      <th className="px-3 py-2 font-medium">{t('col.stage')}</th>
                      <th className="px-3 py-2 font-medium">{t('col.owner')}</th>
                      <th className="px-3 py-2 font-medium">{t('col.followUp')}</th>
                      <th className="px-3 py-2 font-medium">{t('col.activity')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.leads.map((l) => {
                      const s = stageOf.get(l.stage_id);
                      return (
                        <tr key={l.id} className="border-t border-border hover:bg-muted/40">
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              className="accent-primary"
                              aria-label={t('pickLead')}
                              checked={picked.has(l.id)}
                              onChange={(e) => {
                                const n = new Set(picked);
                                if (e.target.checked) n.add(l.id);
                                else n.delete(l.id);
                                setPicked(n);
                              }}
                            />
                          </td>
                          <td className="max-w-64 px-3 py-2">
                            <Link href={`/leads?lead=${l.id}`} className="block truncate font-medium hover:underline">
                              {l.name || l.phone || l.email || '—'}
                            </Link>
                            <p className="truncate text-xs text-muted-foreground">{[l.company, l.phone, l.email].filter(Boolean).join(' · ')}</p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <span className="inline-flex items-center gap-1.5">
                              <span className="size-2 rounded-full" style={{ background: s?.color }} />
                              {s?.name ?? '—'}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs">{l.owner_id ? (l.owner_id === me ? t('ownerMe') : memberName(members, l.owner_id) ?? t('teammate')) : t('ownerNone')}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs">{l.follow_up_at ? format(new Date(l.follow_up_at), 'PP p', { locale: dateLocale }) : '—'}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{l.last_activity_at ? format(new Date(l.last_activity_at), 'PP', { locale: dateLocale }) : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <DistributeDialog
              open={sharing}
              onOpenChange={setSharing}
              source={{ kind: 'leads', definition: ranDef ?? def, ids: picked.size ? [...picked] : undefined, count: targetCount }}
              onDone={() => ranDef && void run(ranDef)}
            />
            <BulkEmailDialog open={emailing} onOpenChange={setEmailing} definition={picked.size ? undefined : (ranDef ?? def)} ids={picked.size ? [...picked] : undefined} count={targetCount} />
            {result.next !== null && (
              <Button variant="outline" size="sm" disabled={busy === 'more'} onClick={() => ranDef && void run(ranDef, result.next ?? 0)}>
                {busy === 'more' && <Loader2 className="size-4 animate-spin" />} {t('loadMore')}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
