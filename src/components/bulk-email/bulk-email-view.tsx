'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Ban, Loader2, Mail, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/components/leads/shared';
import { useCan } from '@/hooks/use-can';
import { usePermissions } from '@/hooks/use-permissions';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';

interface Campaign {
  id: string;
  subject: string;
  body?: string;
  status: 'sending' | 'done' | 'cancelled' | 'failed';
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}
interface Recipient {
  id: string;
  lead_id: string | null;
  email: string;
  name: string | null;
  status: string;
  skip_reason: string | null;
  error: string | null;
  sent_at: string | null;
}

/** CC12: bulk emails sent, their progress, and the do-not-email list. */
export function BulkEmailView() {
  const t = useTranslations('BulkEmail');
  const dateLocale = getDateLocale(useLocale());
  const isAdmin = useCan('edit-settings');
  const { can, loaded } = usePermissions();
  const [tab, setTab] = useState<'sent' | 'blocked'>('sent');
  const [data, setData] = useState<{ campaigns: Campaign[]; limit: number; sent24h: number; emailReady: boolean } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ campaign: Campaign; recipients: Recipient[] } | null>(null);
  const [limitInput, setLimitInput] = useState('');
  const [blocked, setBlocked] = useState<{ suppressions: { email: string; reason: string; created_at: string }[]; total: number } | null>(null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState('');

  const load = useCallback(() => {
    api<{ campaigns: Campaign[]; limit: number; sent24h: number; emailReady: boolean }>('/api/email/campaigns', { cache: 'no-store' })
      .then((d) => {
        setData(d);
        setLimitInput(String(d.limit));
      })
      .catch((err: Error) => toast.error(err.message));
  }, []);
  const loadBlocked = useCallback((query: string) => {
    api<{ suppressions: { email: string; reason: string; created_at: string }[]; total: number }>(`/api/email/suppressions?q=${encodeURIComponent(query)}`, { cache: 'no-store' })
      .then(setBlocked)
      .catch((err: Error) => toast.error(err.message));
  }, []);

  const allowed = can('email.bulk');
  useEffect(() => {
    if (allowed) load();
  }, [allowed, load]);
  // Refresh while something is sending.
  useEffect(() => {
    if (!data?.campaigns.some((c) => c.status === 'sending')) return;
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, [data, load]);
  useEffect(() => {
    if (!allowed || tab !== 'blocked') return;
    const id = setTimeout(() => loadBlocked(q), 250);
    return () => clearTimeout(id);
  }, [allowed, tab, q, loadBlocked]);
  useEffect(() => {
    if (!openId) return;
    api<{ campaign: Campaign; recipients: Recipient[] }>(`/api/email/campaigns/${openId}`, { cache: 'no-store' })
      .then(setDetail)
      .catch((err: Error) => toast.error(err.message));
  }, [openId]);

  if (loaded && !allowed) return <p className="p-6 text-sm text-muted-foreground">{t('noAccess')}</p>;

  const cancel = async (id: string) => {
    if (!window.confirm(t('confirmCancel'))) return;
    try {
      await api(`/api/email/campaigns/${id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) });
      load();
      setOpenId(null);
      setDetail(null);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const saveLimit = async () => {
    try {
      await api('/api/email/limit', { method: 'PUT', body: JSON.stringify({ daily_limit: Number(limitInput) }) });
      toast.success(t('limitSaved'));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const block = async () => {
    try {
      const r = await api<{ added: number }>('/api/email/suppressions', { method: 'POST', body: JSON.stringify({ emails: adding }) });
      toast.success(t('blockedAdded', { count: r.added }));
      setAdding('');
      loadBlocked(q);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const unblock = async (email: string) => {
    if (!window.confirm(t('confirmUnblock', { email }))) return;
    try {
      await api(`/api/email/suppressions?email=${encodeURIComponent(email)}`, { method: 'DELETE' });
      loadBlocked(q);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/email" className="mb-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3" /> {t('backToEmail')}
          </Link>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Mail className="size-5" /> {t('pageTitle')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('pageSubtitle')}</p>
        </div>
        <Link href="/filters" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          {t('newFromFilters')}
        </Link>
      </div>

      {data && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm">
          <span>{t('room', { sent: data.sent24h, limit: data.limit })}</span>
          {isAdmin && data.emailReady && (
            <span className="flex items-center gap-1">
              <Input type="number" min={1} max={100000} className="h-8 w-28" aria-label={t('dailyLimit')} value={limitInput} onChange={(e) => setLimitInput(e.target.value)} />
              <Button size="sm" variant="outline" disabled={limitInput === String(data.limit)} onClick={() => void saveLimit()}>
                {t('saveLimit')}
              </Button>
            </span>
          )}
          {!data.emailReady && (
            <Link href="/settings?tab=email" className="text-primary hover:underline">
              {t('notSetUp')}
            </Link>
          )}
        </div>
      )}

      <div role="tablist" className="flex gap-1 border-b border-border">
        {(['sent', 'blocked'] as const).map((x) => (
          <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === x ? 'border-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {t(`tab_${x}`)}
          </button>
        ))}
      </div>

      {tab === 'sent' ? (
        !data ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : data.campaigns.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('noneYet')}</p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {data.campaigns.map((c) => {
              const done = c.sent + c.failed + c.skipped;
              return (
                <li key={c.id}>
                  <button type="button" className="flex w-full flex-wrap items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/40" onClick={() => setOpenId(c.id)}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{c.subject}</span>
                      <span className="block text-xs text-muted-foreground">{format(new Date(c.created_at), 'PP p', { locale: dateLocale })}</span>
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">{t('counts', { sent: c.sent, failed: c.failed, skipped: c.skipped })}</span>
                    <span className={cn('rounded px-2 py-0.5 text-xs', c.status === 'sending' ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' : c.status === 'failed' ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-muted text-muted-foreground')}>
                      {c.status === 'sending' ? t('progress', { done, total: c.total }) : t(`status.${c.status}`)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Input className="h-9 w-56" value={q} placeholder={t('searchBlocked')} aria-label={t('searchBlocked')} onChange={(e) => setQ(e.target.value)} />
            <span className="flex-1" />
            <Input className="h-9 w-72" value={adding} placeholder={t('blockPlaceholder')} aria-label={t('blockPlaceholder')} onChange={(e) => setAdding(e.target.value)} />
            <Button size="sm" disabled={!adding.trim()} onClick={() => void block()}>
              <Ban className="size-4" /> {t('block')}
            </Button>
          </div>
          {!blocked ? (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          ) : blocked.suppressions.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t('noneBlocked')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {blocked.suppressions.map((s) => (
                <li key={s.email} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{s.email}</span>
                  <span className="text-xs text-muted-foreground">{t(`reason.${s.reason as 'manual'}`)}</span>
                  <span className="text-xs text-muted-foreground">{format(new Date(s.created_at), 'PP', { locale: dateLocale })}</span>
                  <Button variant="ghost" size="icon" className="size-8" aria-label={t('unblock')} onClick={() => void unblock(s.email)}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {blocked && blocked.total > blocked.suppressions.length && <p className="text-xs text-muted-foreground">{t('moreBlocked', { count: blocked.total - blocked.suppressions.length })}</p>}
        </div>
      )}

      <Dialog
        open={openId !== null}
        onOpenChange={(o) => {
          if (!o) {
            setOpenId(null);
            setDetail(null);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{detail?.campaign.subject ?? t('loading')}</DialogTitle>
          </DialogHeader>
          {!detail ? (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          ) : (
            <div className="space-y-3 text-sm">
              {detail.campaign.error && <p className="rounded-md bg-red-50 p-2 text-red-700 dark:bg-red-950 dark:text-red-300">{detail.campaign.error}</p>}
              <p className="whitespace-pre-wrap rounded-md bg-muted p-3">{detail.campaign.body}</p>
              {detail.campaign.status === 'sending' && (
                <Button variant="outline" size="sm" onClick={() => void cancel(detail.campaign.id)}>
                  {t('stopSending')}
                </Button>
              )}
              <ul className="divide-y divide-border rounded-md border border-border">
                {detail.recipients.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 px-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate">
                      {r.lead_id ? (
                        <Link href={`/leads?lead=${r.lead_id}`} className="hover:underline">
                          {r.name || r.email}
                        </Link>
                      ) : (
                        r.name || r.email
                      )}
                      {r.name && r.email !== '-' && <span className="text-xs text-muted-foreground"> · {r.email}</span>}
                    </span>
                    <span className={cn('text-xs', r.status === 'failed' ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')} title={r.error ?? undefined}>
                      {r.status === 'skipped' && r.skip_reason ? t(`skipShort.${r.skip_reason as 'no_email'}`) : t(`rstatus.${r.status as 'sent'}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
