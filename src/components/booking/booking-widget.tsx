'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, Clock, Globe, Hourglass, Loader2, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { buildIcs, googleCalendarLink, outlookCalendarLink, type IcsEvent } from '@/lib/calendar/ics';
import { addDays, localDate, zonedToUtc } from '@/lib/calendar/tz';

export interface WidgetType {
  slug: string;
  name: string;
  description: string | null;
  duration_min: number;
  require_email: boolean;
  ask_company: boolean;
}

interface Props {
  pageSlug: string;
  hostName: string;
  type: WidgetType;
  /** Set when moving an existing booking from the manage page. */
  reschedule?: { token: string; onDone: (startsAt: string, endsAt: string) => void };
  /** Pre-fill (from a personal link sent in the chat, Sprint 7). */
  prefill?: { name?: string; phone?: string; email?: string; company?: string };
  /** The personal link's token, sent back with the booking. */
  link?: string;
}

interface Booked {
  title: string;
  starts_at: string;
  ends_at: string;
  meeting_url: string | null;
  status?: 'scheduled' | 'requested';
  manageToken: string;
}

function guessTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function BookingWidget({ pageSlug, hostName, type, reschedule, prefill, link }: Props) {
  const t = useTranslations('Booking');
  const [tz, setTz] = useState('UTC');
  const [month, setMonth] = useState<string | null>(null); // 'YYYY-MM-01' in guest tz
  const [slots, setSlots] = useState<string[]>([]);
  // Taken times, shown as Busy (never who or why).
  const [busySlots, setBusySlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [step, setStep] = useState<'pick' | 'form' | 'done'>('pick');
  const [form, setForm] = useState({
    name: prefill?.name ?? '',
    phone: prefill?.phone ?? '',
    email: prefill?.email ?? '',
    company: prefill?.company ?? '',
    notes: '',
    website: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    // Browser-only: the guest's own time zone and "this month".
    const zone = guessTimeZone();
    setTz(zone);
    setMonth(localDate(Date.now(), zone).slice(0, 8) + '01');
  }, []);

  useEffect(() => {
    if (!month) return;
    const from = Math.max(Date.now(), zonedToUtc(month, '00:00', tz));
    const nextMonth = addDays(month, 32).slice(0, 8) + '01';
    const to = zonedToUtc(nextMonth, '00:00', tz);
    if (to <= from) {
      setSlots([]);
      setBusySlots([]);
      return;
    }
    let cancelled = false;
    setLoadingSlots(true);
    fetch(
      `/api/book/${encodeURIComponent(pageSlug)}/${encodeURIComponent(type.slug)}/slots?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`,
    )
      .then((r) => (r.ok ? r.json() : { slots: [] }))
      .then((d: { slots: string[]; busy?: string[] }) => {
        if (cancelled) return;
        setSlots(d.slots ?? []);
        setBusySlots(d.busy ?? []);
      })
      .catch(() => {
        if (cancelled) return;
        setSlots([]);
        setBusySlots([]);
      })
      .finally(() => !cancelled && setLoadingSlots(false));
    return () => {
      cancelled = true;
    };
  }, [month, tz, pageSlug, type.slug, refresh]);

  const byDay = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const s of slots) {
      const d = localDate(Date.parse(s), tz);
      map.set(d, [...(map.get(d) ?? []), s]);
    }
    return map;
  }, [slots, tz]);

  // Every time on each day, free and busy, in order.
  const allByDay = useMemo(() => {
    const busySet = new Set(busySlots);
    const map = new Map<string, { at: string; busy: boolean }[]>();
    for (const s of [...slots, ...busySlots].sort((a, b) => Date.parse(a) - Date.parse(b))) {
      const d = localDate(Date.parse(s), tz);
      map.set(d, [...(map.get(d) ?? []), { at: s, busy: busySet.has(s) }]);
    }
    return map;
  }, [slots, busySlots, tz]);

  const timeFmt = useMemo(
    () => new Intl.DateTimeFormat(undefined, { timeZone: tz, hour: 'numeric', minute: '2-digit' }),
    [tz],
  );
  const longDateFmt = useMemo(
    () => new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    [tz],
  );

  if (!month) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const monthStart = month;
  const [y, m] = monthStart.split('-').map(Number);
  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const today = localDate(Date.now(), tz);
  const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
  const weekdayLabels = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(undefined, { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + i))),
  );
  const canGoBack = monthStart > today.slice(0, 8) + '01';

  const shiftMonth = (delta: number) => {
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setMonth(d.toISOString().slice(0, 10));
    setDay(null);
    setSlot(null);
  };

  const pickSlot = async (s: string) => {
    setSlot(s);
    setError(null);
    if (!reschedule) {
      setStep('form');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/book/manage/${encodeURIComponent(reschedule.token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reschedule', start: s }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; starts_at?: string; ends_at?: string };
      if (!res.ok) throw new Error(body.error ?? t('genericError'));
      reschedule.onDone(body.starts_at!, body.ends_at!);
    } catch (err) {
      setError((err as Error).message);
      setSlot(null);
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slot) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/book/${encodeURIComponent(pageSlug)}/${encodeURIComponent(type.slug)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, start: slot, timezone: tz, ...(link ? { link } : {}) }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        meeting?: Omit<Booked, 'manageToken'>;
        manageToken?: string;
      };
      if (!res.ok || !body.meeting || !body.manageToken) {
        if (res.status === 409) {
          setStep('pick');
          setSlot(null);
          setRefresh((n) => n + 1);
        }
        throw new Error(body.error ?? t('genericError'));
      }
      setBooked({ ...body.meeting, manageToken: body.manageToken });
      setStep('done');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  if (step === 'done' && booked) {
    const manageUrl = `${window.location.origin}/book/manage/${booked.manageToken}`;
    const event: IcsEvent = {
      uid: `${booked.manageToken.slice(0, 16)}@wacrm`,
      start: Date.parse(booked.starts_at),
      end: Date.parse(booked.ends_at),
      title: `${type.name} with ${hostName}`,
      description: [booked.meeting_url ? `${t('joinLink')}: ${booked.meeting_url}` : '', `${t('manageLink')}: ${manageUrl}`]
        .filter(Boolean)
        .join('\n'),
      location: booked.meeting_url,
      url: booked.meeting_url,
    };
    const downloadIcs = () => {
      const blob = new Blob([buildIcs([event])], { type: 'text/calendar;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'meeting.ics';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const pending = booked.status === 'requested';
    return (
      <div className="space-y-5 text-center">
        {pending ? <Hourglass className="mx-auto size-12 text-primary" /> : <CheckCircle2 className="mx-auto size-12 text-primary" />}
        <div>
          <h2 className="text-xl font-semibold text-foreground">{pending ? t('requestSentTitle') : t('confirmedTitle')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {pending ? t('requestSentDesc', { host: hostName }) : t('confirmedDesc', { host: hostName })}
          </p>
        </div>
        <div className="mx-auto max-w-sm space-y-2 rounded-lg border border-border p-4 text-left text-sm">
          <p className="font-medium text-foreground">{type.name}</p>
          <p className="flex items-center gap-2 text-muted-foreground">
            <Clock className="size-4" />
            {longDateFmt.format(new Date(booked.starts_at))}, {timeFmt.format(new Date(booked.starts_at))} –{' '}
            {timeFmt.format(new Date(booked.ends_at))}
          </p>
          <p className="flex items-center gap-2 text-muted-foreground">
            <Globe className="size-4" /> {tz}
          </p>
          {!pending && booked.meeting_url && (
            <a href={booked.meeting_url} target="_blank" rel="noreferrer" className="flex items-center gap-2 break-all text-primary underline">
              <Video className="size-4 shrink-0" /> {booked.meeting_url}
            </a>
          )}
        </div>
        {!pending && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" onClick={downloadIcs}>
            <CalendarPlus className="size-4" /> {t('addIcs')}
          </Button>
          <a className={buttonVariants({ variant: 'outline', size: 'sm' })} href={googleCalendarLink(event)} target="_blank" rel="noreferrer">
            Google
          </a>
          <a className={buttonVariants({ variant: 'outline', size: 'sm' })} href={outlookCalendarLink(event)} target="_blank" rel="noreferrer">
            Outlook
          </a>
        </div>
        )}
        <p className="text-xs text-muted-foreground">
          {pending ? t('requestManageHint') : t('manageHint')}{' '}
          <a href={manageUrl} className="text-primary underline">
            {t('manageAction')}
          </a>
        </p>
      </div>
    );
  }

  if (step === 'form' && slot) {
    return (
      <form onSubmit={submit} className="space-y-4">
        <button type="button" onClick={() => setStep('pick')} className="flex items-center gap-1 text-sm text-primary">
          <ChevronLeft className="size-4" /> {t('back')}
        </button>
        <div className="rounded-lg bg-muted p-3 text-sm">
          <p className="font-medium text-foreground">{type.name}</p>
          <p className="text-muted-foreground">
            {longDateFmt.format(new Date(slot))}, {timeFmt.format(new Date(slot))} ({tz})
          </p>
        </div>
        <label className="block text-sm">
          <span className="font-medium text-foreground">{t('name')} *</span>
          <Input className="mt-1" required maxLength={120} autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-foreground">{t('phone')} *</span>
          <Input className="mt-1" required type="tel" maxLength={40} autoComplete="tel" placeholder="+8801712345678" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <span className="mt-1 block text-xs text-muted-foreground">{t('phoneHint')}</span>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-foreground">
            {t('email')} {type.require_email ? '*' : ''}
          </span>
          <Input className="mt-1" type="email" required={type.require_email} maxLength={254} autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        {type.ask_company && (
          <label className="block text-sm">
            <span className="font-medium text-foreground">{t('company')}</span>
            <Input className="mt-1" maxLength={120} autoComplete="organization" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
          </label>
        )}
        <label className="block text-sm">
          <span className="font-medium text-foreground">{t('notes')}</span>
          <textarea
            className="mt-1 min-h-20 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            maxLength={1000}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </label>
        {/* Hidden from people; bots fill it in. */}
        <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={submitting}>
          {submitting && <Loader2 className="size-4 animate-spin" />}
          {t('confirm')}
        </Button>
      </form>
    );
  }

  const daySlots = day ? allByDay.get(day) ?? [] : [];

  return (
    <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_200px]">
      <div>
        <div className="mb-3 flex items-center justify-between">
          <p className="font-medium text-foreground">{monthLabel}</p>
          <div className="flex gap-1">
            <Button variant="ghost" size="icon" aria-label={t('prevMonth')} disabled={!canGoBack} onClick={() => shiftMonth(-1)}>
              <ChevronLeft className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('nextMonth')} onClick={() => shiftMonth(1)}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
          {weekdayLabels.map((w, i) => (
            <div key={i} className="py-1">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: firstWeekday }, (_, i) => (
            <div key={`b${i}`} />
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const d = `${monthStart.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
            const has = byDay.has(d);
            // A day with only taken times can still be opened to see them.
            const fullyBusy = !has && allByDay.has(d);
            const selected = d === day;
            return (
              <button
                key={d}
                type="button"
                disabled={!has && !fullyBusy}
                onClick={() => {
                  setDay(d);
                  setSlot(null);
                }}
                className={`aspect-square rounded-full text-sm transition-colors ${
                  selected
                    ? 'bg-primary font-semibold text-primary-foreground'
                    : has
                      ? 'bg-primary/10 font-medium text-primary hover:bg-primary/20'
                      : fullyBusy
                        ? 'text-muted-foreground line-through decoration-muted-foreground/50 hover:bg-muted'
                        : 'text-muted-foreground/50'
                } ${d === today && !selected ? 'ring-1 ring-primary/40' : ''}`}
                aria-label={d}
                aria-pressed={selected}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <Globe className="size-3.5" /> {t('timesIn', { tz })}
          {loadingSlots && <Loader2 className="ml-1 size-3.5 animate-spin" />}
        </p>
        {!loadingSlots && slots.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{t('noSlotsMonth')}</p>}
      </div>
      <div>
        {day ? (
          <>
            <p className="mb-2 text-sm font-medium text-foreground">{longDateFmt.format(new Date(daySlots[0]?.at ?? Date.now()))}</p>
            <div className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
              {daySlots.map(({ at: s, busy }) =>
                busy ? (
                  <Button key={s} variant="outline" disabled aria-label={t('busySlot', { time: timeFmt.format(new Date(s)) })} className="justify-between text-muted-foreground">
                    <span className="line-through">{timeFmt.format(new Date(s))}</span>
                    <span className="text-xs font-normal">{t('busy')}</span>
                  </Button>
                ) : (
                  <Button key={s} variant={slot === s ? 'default' : 'outline'} disabled={submitting} onClick={() => void pickSlot(s)}>
                    {submitting && slot === s && <Loader2 className="size-4 animate-spin" />}
                    {timeFmt.format(new Date(s))}
                  </Button>
                ),
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t('pickDay')}</p>
        )}
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}

