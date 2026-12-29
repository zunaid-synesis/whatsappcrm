'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlarmClock, CalendarDays, Loader2, PhoneCall, RefreshCw, Sparkles, Sun, Target } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { api } from '@/components/leads/shared';
import { saveQueue } from '@/components/leads/call-queue';
import { getDateLocale } from '@/i18n/date-locale';
import type { MyDay } from '@/lib/my-day/server';
import { cn } from '@/lib/utils';

type Data = Omit<MyDay, 'facts'> & { summary: string | null; generated_at: string | null; aiReady: boolean };

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** CC11: the agent's morning overview. */
export function MyDayView() {
  const t = useTranslations('MyDay');
  const router = useRouter();
  const dateLocale = getDateLocale(useLocale());
  const [data, setData] = useState<Data | null>(null);
  const [writing, setWriting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const write = useCallback(async () => {
    setWriting(true);
    setAiError(null);
    try {
      const r = await api<{ summary: string; generated_at: string }>('/api/my-day/summary', { method: 'POST', body: JSON.stringify({ tz: tz() }) });
      setData((d) => (d ? { ...d, ...r } : d));
    } catch (err) {
      setAiError((err as Error).message);
    } finally {
      setWriting(false);
    }
  }, []);

  useEffect(() => {
    api<Data>(`/api/my-day?tz=${encodeURIComponent(tz())}`, { cache: 'no-store' })
      .then((d) => {
        setData(d);
        const busy = d.meetings.length || d.tasks.length || d.call_first.length || d.new_leads.length;
        if (d.aiReady && !d.summary && busy) void write();
      })
      .catch((err: Error) => toast.error(err.message));
  }, [write]);

  if (!data) return <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />;

  const callable = data.call_first.filter((c) => c.contact_id && c.phone);
  const startCalling = () => {
    if (!callable.length) return;
    saveQueue({ items: callable.map((c) => ({ id: c.id, contact_id: c.contact_id as string, name: c.name, phone: c.phone as string, company: c.company })), index: 0 });
    router.push(`/leads/${callable[0].id}/call`);
  };
  const time = (iso: string) => format(new Date(iso), 'p', { locale: dateLocale });
  const overdue = data.tasks.filter((x) => x.overdue).length;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 lg:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <Sun className="size-5" /> {t('title')}
        </h1>
        <p className="text-sm text-muted-foreground">{format(new Date(`${data.day}T12:00:00`), 'PPPP', { locale: dateLocale })}</p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t('statMeetings')} value={data.meetings.length} />
        <Stat label={t('statTasks')} value={data.tasks.length} hint={overdue ? t('overdueCount', { count: overdue }) : undefined} alert={overdue > 0} />
        <Stat label={t('statNew')} value={data.new_leads.length} />
        <Stat label={t('statPending')} value={data.pending_count} hint={t('ofOpen', { count: data.open_leads })} />
      </div>

      <section className="rounded-xl border border-border bg-card p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="size-4 text-primary" /> {t('plan')}
          </h2>
          {data.aiReady && (
            <Button variant="ghost" size="sm" disabled={writing} onClick={() => void write()}>
              {writing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {data.summary ? t('rewrite') : t('writePlan')}
            </Button>
          )}
        </div>
        {writing && !data.summary ? (
          <p className="text-sm text-muted-foreground">{t('writing')}</p>
        ) : data.summary ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{data.summary}</p>
        ) : (
          <p className="text-sm text-muted-foreground">{aiError ?? (data.aiReady ? t('quietDay') : t('noAi'))}</p>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <PhoneCall className="size-4" /> {t('callFirst')}
          </h2>
          {callable.length > 0 && (
            <Button size="sm" onClick={startCalling}>
              <PhoneCall className="size-4" /> {t('callInOrder', { count: callable.length })}
            </Button>
          )}
        </div>
        {data.call_first.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('nobodyToCall')}</p>
        ) : (
          <ol className="divide-y divide-border rounded-xl border border-border bg-card">
            {data.call_first.map((c, i) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-5 text-right text-sm font-semibold tabular-nums text-muted-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <Link href={`/leads/${c.id}/call`} className="block truncate text-sm font-medium hover:underline">
                    {c.name || c.phone || t('unnamed')}
                  </Link>
                  <p className="truncate text-xs text-muted-foreground">{[c.company, c.stage].filter(Boolean).join(' · ')}</p>
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  {c.reasons.map((r) => (
                    <span key={r} className={cn('rounded px-1.5 py-0.5 text-xs', r === 'overdue' ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300' : 'bg-muted text-muted-foreground')}>
                      {t(`reason.${r}`)}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <CalendarDays className="size-4" /> {t('meetings')}
          </h2>
          {data.meetings.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noMeetings')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {data.meetings.map((m) => (
                <li key={m.id} className="flex gap-3 px-3 py-2 text-sm">
                  <span className="w-16 shrink-0 font-medium tabular-nums">{time(m.starts_at)}</span>
                  <span className="min-w-0">
                    <span className="block truncate">{m.title}</span>
                    {(m.contact_name || m.company) && <span className="block truncate text-xs text-muted-foreground">{[m.contact_name, m.company].filter(Boolean).join(' · ')}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link href="/calendar" className="text-xs text-primary hover:underline">
            {t('openCalendar')}
          </Link>
        </section>

        <section className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <AlarmClock className="size-4" /> {t('tasks')}
          </h2>
          {data.tasks.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noTasks')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border bg-card">
              {data.tasks.slice(0, 12).map((x) => (
                <li key={x.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: x.color ?? '#94a3b8' }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {x.type ?? t('task')}
                      {x.lead_name ? ` · ${x.lead_name}` : ''}
                    </span>
                    {x.description && <span className="block truncate text-xs text-muted-foreground">{x.description}</span>}
                  </span>
                  <span className={cn('shrink-0 text-xs tabular-nums', x.overdue ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')}>{x.due_at ? (x.overdue ? t('overdue') : time(x.due_at)) : ''}</span>
                </li>
              ))}
            </ul>
          )}
          <Link href="/tasks" className="text-xs text-primary hover:underline">
            {t('openTasks')}
          </Link>
        </section>
      </div>

      {data.new_leads.length > 0 && (
        <section className="space-y-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Target className="size-4" /> {t('newLeads')}
          </h2>
          <div className="flex flex-wrap gap-2">
            {data.new_leads.slice(0, 30).map((l) => (
              <Link key={l.id} href={`/leads?lead=${l.id}`} className="rounded-full border border-border px-3 py-1 text-sm hover:bg-muted">
                {l.name || l.phone || t('unnamed')}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, hint, alert }: { label: string; value: number; hint?: string; alert?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className={cn('text-xs', alert ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground')}>{hint}</p>}
    </div>
  );
}
