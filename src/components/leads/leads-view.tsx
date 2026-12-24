'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { AlarmClock, Columns3, Hand, List, Loader2, Plus, Search, Settings2, Target, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { useAuth } from '@/hooks/use-auth';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import { LEAD_SOURCES, leadLabel } from '@/lib/leads/core';
import { AddLeadDialog } from './add-lead-dialog';
import { ImportLeadsDialog } from './import-leads-dialog';
import { LeadDrawer } from './lead-drawer';
import { SELECT, api, fetchMembers, fetchStages, memberName, type Lead, type Member, type StageWithCount } from './shared';

type View = 'list' | 'board';
const VIEW_KEY = 'leads.view';

interface Filters {
  q: string;
  stage: string;
  source: string;
  owner: string;
  follow: string;
}

function query(f: Filters, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) p.set(k, v);
  p.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  return p.toString();
}

export function LeadsView() {
  const t = useTranslations('Leads');
  const dateLocale = getDateLocale(useLocale());
  const { user } = useAuth();
  const me = user?.id ?? null;
  const canWrite = useCan('send-messages');
  const canAdmin = useCan('edit-settings');

  const [view, setView] = useState<View>('list');
  const [stages, setStages] = useState<StageWithCount[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [total, setTotal] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [filters, setFilters] = useState<Filters>({ q: '', stage: '', source: '', owner: '', follow: '' });
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem(VIEW_KEY);
    if (saved === 'board') queueMicrotask(() => setView('board'));
    // Links from alerts: /leads?lead=<id>, /leads?owner=none, /leads?follow=overdue
    const url = new URLSearchParams(window.location.search);
    const lead = url.get('lead');
    const owner = url.get('owner');
    const follow = url.get('follow');
    if (lead || owner || follow) {
      queueMicrotask(() => {
        if (lead && /^[0-9a-f-]{36}$/i.test(lead)) setOpenId(lead);
        if (owner || follow) setFilters((f) => ({ ...f, owner: owner ?? f.owner, follow: follow ?? f.follow }));
      });
    }
    fetchStages().then(setStages).catch(() => undefined);
    fetchMembers().then(setMembers).catch(() => undefined);
  }, []);

  // Debounced search box.
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() })), 300);
    return () => clearTimeout(id);
  }, [search]);

  const load = useCallback(() => {
    const extra: Record<string, string> = view === 'board' ? { board: '1', stage: '' } : {};
    return api<{ leads: Lead[]; total: number; next: number | null }>(`/api/leads?${query(filters, extra)}`)
      .then((d) => {
        setLeads(d.leads);
        setTotal(d.total);
        setNext(d.next);
      })
      .catch((err: Error) => {
        setLeads([]);
        toast.error(err.message);
      });
  }, [filters, view]);

  useEffect(() => {
    void load();
  }, [load]);

  const reloadAll = () => {
    void load();
    fetchStages().then(setStages).catch(() => undefined);
  };

  const more = async () => {
    if (next === null) return;
    setLoadingMore(true);
    try {
      const d = await api<{ leads: Lead[]; next: number | null }>(`/api/leads?${query(filters, { offset: String(next) })}`);
      setLeads((list) => [...(list ?? []), ...d.leads]);
      setNext(d.next);
    } finally {
      setLoadingMore(false);
    }
  };

  const switchView = (v: View) => {
    setView(v);
    window.localStorage.setItem(VIEW_KEY, v);
  };

  const patchLocal = (lead: Lead) => setLeads((list) => list?.map((l) => (l.id === lead.id ? lead : l)) ?? null);

  const claim = async (lead: Lead) => {
    try {
      const d = await api<{ lead: Lead }>(`/api/leads/${lead.id}/claim`, { method: 'POST' });
      patchLocal(d.lead);
      toast.success(t('claimed'));
    } catch (err) {
      toast.error((err as Error).message);
      void load();
    }
  };

  const moveStage = async (lead: Lead, stageId: string) => {
    if (lead.stage_id === stageId) return;
    patchLocal({ ...lead, stage_id: stageId });
    try {
      const d = await api<{ lead: Lead }>(`/api/leads/${lead.id}`, { method: 'PATCH', body: JSON.stringify({ stage_id: stageId }) });
      patchLocal(d.lead);
      fetchStages().then(setStages).catch(() => undefined);
    } catch (err) {
      toast.error((err as Error).message);
      void load();
    }
  };

  const stageById = useMemo(() => new Map(stages.map((s) => [s.id, s])), [stages]);
  const set = (k: keyof Filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const now = Date.now();

  const followChip = (l: Lead) => {
    if (!l.follow_up_at) return null;
    const ts = Date.parse(l.follow_up_at);
    const overdue = ts < now;
    return (
      <span className={cn('inline-flex items-center gap-1 text-xs', overdue ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')}>
        <AlarmClock className="size-3" />
        {formatDistanceToNow(new Date(ts), { addSuffix: true, locale: dateLocale })}
      </span>
    );
  };

  const ownerCell = (l: Lead) => {
    if (l.owner_id) return <span className="truncate text-xs text-muted-foreground">{l.owner_id === me ? t('you') : memberName(members, l.owner_id) ?? t('teammate')}</span>;
    return canWrite ? (
      <Button
        size="sm"
        variant="outline"
        className="h-7"
        onClick={(e) => {
          e.stopPropagation();
          void claim(l);
        }}
      >
        <Hand className="size-3.5" /> {t('claim')}
      </Button>
    ) : (
      <span className="text-xs text-muted-foreground">{t('unassigned')}</span>
    );
  };

  const stageDot = (id: string) => {
    const s = stageById.get(id);
    return s ? (
      <span className="inline-flex items-center gap-1.5 text-xs">
        <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
        {s.name}
      </span>
    ) : null;
  };

  return (
    <div className="flex h-[calc(100dvh-3.5rem-env(safe-area-inset-top)-2rem)] flex-col sm:h-[calc(100dvh-3.5rem-env(safe-area-inset-top)-3rem)]">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
          <Target className="size-5 text-primary" /> {t('title')}
        </h1>
        <span className="text-sm text-muted-foreground">{t('total', { count: total })}</span>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex rounded-md border border-border p-0.5">
            <Button variant={view === 'list' ? 'secondary' : 'ghost'} size="icon-sm" onClick={() => switchView('list')} aria-label={t('listView')} title={t('listView')}>
              <List className="size-4" />
            </Button>
            <Button variant={view === 'board' ? 'secondary' : 'ghost'} size="icon-sm" onClick={() => switchView('board')} aria-label={t('boardView')} title={t('boardView')}>
              <Columns3 className="size-4" />
            </Button>
          </div>
          {canAdmin && (
            <Link href="/settings?tab=lead-stages" className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label={t('stagesSettings')} title={t('stagesSettings')}>
              <Settings2 className="size-4" />
            </Link>
          )}
          {canWrite && (
            <>
              <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
                <Upload className="size-4" /> {t('importButton')}
              </Button>
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus className="size-4" /> {t('add')}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('search')} aria-label={t('search')} className="pl-8" />
        </div>
        {view === 'list' && (
          <select className={SELECT} value={filters.stage} onChange={(e) => set('stage', e.target.value)} aria-label={t('stage')}>
            <option value="">{t('allStages')}</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.lead_count})
              </option>
            ))}
          </select>
        )}
        <select className={SELECT} value={filters.owner} onChange={(e) => set('owner', e.target.value)} aria-label={t('owner')}>
          <option value="">{t('everyone')}</option>
          <option value="none">{t('pool')}</option>
          <option value="me">{t('mine')}</option>
          {members
            .filter((m) => m.user_id !== me)
            .map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || t('teammate')}
              </option>
            ))}
        </select>
        <select className={SELECT} value={filters.source} onChange={(e) => set('source', e.target.value)} aria-label={t('source')}>
          <option value="">{t('allSources')}</option>
          {LEAD_SOURCES.map((s) => (
            <option key={s} value={s}>
              {t(`sources.${s}`)}
            </option>
          ))}
        </select>
        <select className={SELECT} value={filters.follow} onChange={(e) => set('follow', e.target.value)} aria-label={t('followUp')}>
          <option value="">{t('anyFollowUp')}</option>
          <option value="overdue">{t('followOverdue')}</option>
          <option value="today">{t('followToday')}</option>
          <option value="upcoming">{t('followUpcoming')}</option>
        </select>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-card">
        {leads === null ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : leads.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <Target className="size-8 text-muted-foreground" />
            <p className="font-medium text-foreground">{t('emptyTitle')}</p>
            <p className="max-w-sm text-sm text-muted-foreground">{t('emptyBody')}</p>
          </div>
        ) : view === 'list' ? (
          <div className="h-full overflow-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="sticky top-0 z-10 bg-card text-left text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 font-medium">{t('colLead')}</th>
                  <th className="px-3 py-2 font-medium">{t('stage')}</th>
                  <th className="px-3 py-2 font-medium">{t('source')}</th>
                  <th className="px-3 py-2 font-medium">{t('owner')}</th>
                  <th className="px-3 py-2 font-medium">{t('followUp')}</th>
                  <th className="px-3 py-2 font-medium">{t('colAdded')}</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((l) => (
                  <tr key={l.id} onClick={() => setOpenId(l.id)} className="cursor-pointer border-b border-border/60 hover:bg-muted/50">
                    <td className="max-w-[16rem] px-3 py-2">
                      <p className="truncate font-medium text-foreground">{leadLabel(l)}</p>
                      <p className="truncate text-xs text-muted-foreground">{[l.company, l.name ? l.phone || l.email : null].filter(Boolean).join(' · ')}</p>
                    </td>
                    <td className="px-3 py-2">{stageDot(l.stage_id)}</td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      <p>{t(`sources.${l.source}`)}</p>
                      {l.source_detail && <p className="max-w-[12rem] truncate">{l.source_detail}</p>}
                    </td>
                    <td className="px-3 py-2">{ownerCell(l)}</td>
                    <td className="px-3 py-2">{followChip(l)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(l.created_at), { addSuffix: true, locale: dateLocale })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {next !== null && (
              <div className="p-3 text-center">
                <Button variant="outline" size="sm" onClick={() => void more()} disabled={loadingMore}>
                  {loadingMore && <Loader2 className="size-4 animate-spin" />} {t('loadMore')}
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex h-full gap-3 overflow-x-auto p-3">
            {stages.map((s) => {
              const items = leads.filter((l) => l.stage_id === s.id);
              return (
                <div
                  key={s.id}
                  className="flex w-64 shrink-0 flex-col rounded-lg bg-muted/40"
                  onDragOver={(e) => canWrite && e.preventDefault()}
                  onDrop={(e) => {
                    const id = e.dataTransfer.getData('text/lead');
                    const lead = leads.find((l) => l.id === id);
                    if (lead) void moveStage(lead, s.id);
                  }}
                >
                  <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                    <span className="size-2 rounded-full" style={{ backgroundColor: s.color }} />
                    <span className="truncate text-sm font-medium text-foreground">{s.name}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{items.length}</span>
                  </div>
                  <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
                    {items.map((l) => (
                      <div
                        key={l.id}
                        draggable={canWrite}
                        onDragStart={(e) => e.dataTransfer.setData('text/lead', l.id)}
                        onClick={() => setOpenId(l.id)}
                        className="cursor-pointer space-y-1 rounded-md border border-border bg-card p-2 shadow-xs hover:border-primary/40"
                      >
                        <p className="truncate text-sm font-medium text-foreground">{leadLabel(l)}</p>
                        {l.company && <p className="truncate text-xs text-muted-foreground">{l.company}</p>}
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] text-muted-foreground">{t(`sources.${l.source}`)}</span>
                          {ownerCell(l)}
                        </div>
                        {followChip(l)}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <LeadDrawer
        leadId={openId}
        stages={stages}
        members={members}
        onClose={() => setOpenId(null)}
        onChanged={(lead) => {
          if (lead) patchLocal(lead);
          else reloadAll();
          fetchStages().then(setStages).catch(() => undefined);
        }}
      />
      <AddLeadDialog
        open={adding}
        stages={stages}
        onClose={() => setAdding(false)}
        onAdded={(id) => {
          setAdding(false);
          reloadAll();
          setOpenId(id);
        }}
      />
      <ImportLeadsDialog
        open={importing}
        stages={stages}
        onClose={() => setImporting(false)}
        onDone={() => {
          reloadAll();
        }}
      />
    </div>
  );
}
