'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Mic, Star } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SELECT, api, memberName, type Member } from '@/components/leads/shared';
import { getDateLocale } from '@/i18n/date-locale';
import { formatSeconds } from '@/lib/calls/activity';
import type { CallOutcome } from '@/lib/calls/core';
import { cn } from '@/lib/utils';
import { RecordingPlayer } from './recording-player';
import { ReviewForm } from './review-form';

export interface LogCall {
  id: string;
  user_id: string | null;
  contact_id: string | null;
  lead_id: string | null;
  number: string | null;
  direction: string | null;
  outcome: string | null;
  outcome_label: string | null;
  connected: boolean | null;
  note: string | null;
  started_at: string;
  logged_at: string | null;
  duration_seconds: number | null;
  lead_name: string | null;
  contact_name: string | null;
  has_recording: boolean;
  can_play: boolean;
  review: { total: number; max_total: number } | null;
}

interface Data {
  calls: LogCall[];
  total: number;
  next: number | null;
  all: boolean;
  qa: boolean;
}

export interface LogPreset {
  agent?: string;
  recording?: boolean;
  reviewed?: '0';
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** CC6 call activity log (and, with preset recording + unreviewed, the CC7 QA queue). */
export function CallLog({ members, me, preset, qaMode }: { members: Member[]; me: string | null; preset?: LogPreset; qaMode?: boolean }) {
  const t = useTranslations('CallsPage');
  const tl = useTranslations('Leads');
  const dateLocale = getDateLocale(useLocale());
  const [filters, setFilters] = useState({ from: '', to: '', agent: preset?.agent ?? '', outcome: '', direction: '', recording: !!preset?.recording, unlogged: false, reviewed: preset?.reviewed ?? '', q: '' });
  const [data, setData] = useState<Data | null>(null);
  const [outcomes, setOutcomes] = useState<CallOutcome[]>([]);
  const [open, setOpen] = useState<LogCall | null>(null);
  const [more, setMore] = useState(false);

  const query = useCallback(
    (offset = 0) => {
      const p = new URLSearchParams({ tz: tz(), offset: String(offset) });
      for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v === true ? '1' : String(v));
      return `/api/calls/log?${p.toString()}`;
    },
    [filters],
  );
  const load = useCallback(() => {
    setData(null);
    api<Data>(query(), { cache: 'no-store' })
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
  }, [query]);

  useEffect(() => {
    const id = setTimeout(load, filters.q ? 300 : 0);
    return () => clearTimeout(id);
  }, [load, filters.q]);
  useEffect(() => {
    api<{ outcomes: CallOutcome[] }>('/api/calls/outcomes')
      .then((d) => setOutcomes(d.outcomes))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (preset?.agent) setFilters((f) => ({ ...f, agent: preset.agent as string }));
  }, [preset?.agent]);

  const loadMore = async () => {
    if (!data?.next) return;
    setMore(true);
    try {
      const d = await api<Data>(query(data.next), { cache: 'no-store' });
      setData({ ...d, calls: [...data.calls, ...d.calls] });
    } finally {
      setMore(false);
    }
  };

  const who = (id: string | null) => (id ? (id === me ? tl('you') : memberName(members, id) ?? tl('teammate')) : t('noAgent'));
  const set = (k: keyof typeof filters, v: string | boolean) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <Input className="h-9 w-48" value={filters.q} placeholder={t('searchCalls')} aria-label={t('searchCalls')} onChange={(e) => set('q', e.target.value)} />
        <label className="grid gap-0.5 text-xs text-muted-foreground">
          {t('from')}
          <Input type="date" className="h-9 w-36" value={filters.from} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="grid gap-0.5 text-xs text-muted-foreground">
          {t('to')}
          <Input type="date" className="h-9 w-36" value={filters.to} onChange={(e) => set('to', e.target.value)} />
        </label>
        {data?.all && (
          <select aria-label={t('agent')} className={SELECT} value={filters.agent} onChange={(e) => set('agent', e.target.value)}>
            <option value="">{t('allAgents')}</option>
            <option value="me">{tl('you')}</option>
            {members
              .filter((m) => m.user_id !== me)
              .map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.full_name || tl('teammate')}
                </option>
              ))}
          </select>
        )}
        {!qaMode && (
          <>
            <select aria-label={t('outcome')} className={SELECT} value={filters.outcome} onChange={(e) => set('outcome', e.target.value)}>
              <option value="">{t('allOutcomes')}</option>
              <option value="none">{t('noOutcome')}</option>
              {outcomes.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
            <select aria-label={t('direction')} className={SELECT} value={filters.direction} onChange={(e) => set('direction', e.target.value)}>
              <option value="">{t('bothDirections')}</option>
              <option value="outbound">{t('outbound')}</option>
              <option value="inbound">{t('inbound')}</option>
            </select>
            <label className="flex h-9 items-center gap-1.5 text-sm">
              <input type="checkbox" className="accent-primary" checked={filters.recording} onChange={(e) => set('recording', e.target.checked)} /> {t('withRecording')}
            </label>
            <label className="flex h-9 items-center gap-1.5 text-sm">
              <input type="checkbox" className="accent-primary" checked={filters.unlogged} onChange={(e) => set('unlogged', e.target.checked)} /> {t('notLoggedOnly')}
            </label>
          </>
        )}
        {qaMode && (
          <label className="flex h-9 items-center gap-1.5 text-sm">
            <input type="checkbox" className="accent-primary" checked={filters.reviewed === '0'} onChange={(e) => set('reviewed', e.target.checked ? '0' : '')} /> {t('unreviewedOnly')}
          </label>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        {!data ? (
          <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />
        ) : data.calls.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{qaMode ? t('qaEmpty') : t('noCallsFound')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('when')}</th>
                <th className="px-3 py-2 font-medium">{t('who')}</th>
                <th className="px-3 py-2 font-medium">{t('agent')}</th>
                <th className="px-3 py-2 font-medium">{t('outcome')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('length')}</th>
                <th className="px-3 py-2 font-medium">{t('note')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.calls.map((c) => (
                <tr key={c.id} className="cursor-pointer border-t border-border hover:bg-muted/40" onClick={() => setOpen(c)}>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{format(new Date(c.started_at), 'PP p', { locale: dateLocale })}</td>
                  <td className="max-w-48 px-3 py-2">
                    <p className="truncate">{c.lead_name || c.contact_name || c.number || '—'}</p>
                    {c.direction === 'inbound' && <p className="text-xs text-muted-foreground">{t('inbound')}</p>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs">{who(c.user_id)}</td>
                  <td className={cn('whitespace-nowrap px-3 py-2', c.connected === false && 'text-muted-foreground')}>{c.outcome_label ?? (c.logged_at ? t('noOutcome') : t('notLogged'))}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-xs">{c.duration_seconds ? formatSeconds(c.duration_seconds) : '—'}</td>
                  <td className="max-w-64 truncate px-3 py-2 text-xs text-muted-foreground">{c.note}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                      {c.has_recording && <Mic className="size-3.5" aria-label={t('hasRecording')} />}
                      {c.review && (
                        <span className="inline-flex items-center gap-0.5">
                          <Star className="size-3.5" /> {Math.round((c.review.total / Math.max(1, c.review.max_total)) * 100)}%
                        </span>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && (
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{t('callCount', { count: data.total })}</span>
          {data.next !== null && (
            <Button variant="outline" size="sm" disabled={more} onClick={() => void loadMore()}>
              {more && <Loader2 className="size-4 animate-spin" />} {t('loadMore')}
            </Button>
          )}
        </div>
      )}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>{open.lead_name || open.contact_name || open.number || t('call')}</DialogTitle>
                <DialogDescription>
                  {format(new Date(open.started_at), 'PPpp', { locale: dateLocale })} · {who(open.user_id)}
                  {open.duration_seconds ? ` · ${formatSeconds(open.duration_seconds)}` : ''}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <p className="text-sm">
                  <span className="font-medium">{open.outcome_label ?? (open.logged_at ? t('noOutcome') : t('notLogged'))}</span>
                  {open.number && <span className="ml-2 font-mono text-xs text-muted-foreground">{open.number}</span>}
                </p>
                {open.note && <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-sm">{open.note}</p>}
                {open.can_play ? <RecordingPlayer key={open.id} callId={open.id} autoLoad /> : open.has_recording ? <p className="text-xs text-muted-foreground">{t('recordingNoAccess')}</p> : null}
                {open.lead_id && (
                  <Link href={`/leads/${open.lead_id}/call`} className="inline-block text-sm text-primary hover:underline">
                    {t('openCallScreen')}
                  </Link>
                )}
                {(data?.qa || open.user_id === me) && (
                  <div className="border-t border-border pt-3">
                    <p className="mb-2 text-sm font-semibold">{t('qaReview')}</p>
                    <ReviewForm
                      key={open.id}
                      callId={open.id}
                      onSaved={(r) => {
                        const review = r ? { total: r.total, max_total: r.max_total } : null;
                        setData((d) => (d ? { ...d, calls: d.calls.map((x) => (x.id === open.id ? { ...x, review } : x)) } : d));
                      }}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
