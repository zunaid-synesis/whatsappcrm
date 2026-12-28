'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isToday,
  startOfDay,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight, Link2, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { hasMinRole } from '@/lib/auth/roles';
import { createClient } from '@/lib/supabase/client';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import { MeetingDetailSheet } from './meeting-detail-sheet';
import { NewMeetingDialog } from './new-meeting-dialog';
import { hostColor, layoutLanes, type CalendarHost, type CalendarMeeting } from './types';
import { TodayCard } from './today-card';
import { WaitingRequests } from './waiting-requests';

type View = 'month' | 'week' | 'day' | 'list';
const HOUR_PX = 48;
const SELECT =
  'h-8 rounded-lg border border-border bg-background px-2 text-sm text-foreground outline-none focus:border-primary';

function rangeFor(view: View, cursor: Date, weekStartsOn: 0 | 1) {
  if (view === 'month') {
    const start = startOfWeek(startOfMonth(cursor), { weekStartsOn });
    const end = addDays(endOfWeek(endOfMonth(cursor), { weekStartsOn }), 1);
    return { start, end: startOfDay(end) };
  }
  if (view === 'week') {
    const start = startOfWeek(cursor, { weekStartsOn });
    return { start, end: addDays(start, 7) };
  }
  if (view === 'day') return { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 1) };
  return { start: startOfDay(cursor), end: addDays(startOfDay(cursor), 30) };
}

export function CalendarView() {
  const t = useTranslations('Calendar');
  const dateLocale = getDateLocale(useLocale());
  const { accountRole } = useAuth();
  const canEdit = !!accountRole && hasMinRole(accountRole, 'agent');
  const [view, setView] = useState<View>('week');
  const [cursor, setCursor] = useState(() => new Date());
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  const [host, setHost] = useState<string>('');
  const [meetings, setMeetings] = useState<CalendarMeeting[]>([]);
  // My linked calendars' busy times (Google, Outlook, iCal), shown grey.
  const [busy, setBusy] = useState<{ start: string; end: string; title: string | null }[]>([]);
  const [hosts, setHosts] = useState<CalendarHost[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<CalendarMeeting | null>(null);
  const [newAt, setNewAt] = useState<Date | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  const weekStartsOn: 0 | 1 = 1;
  const range = useMemo(() => rangeFor(view, cursor, weekStartsOn), [view, cursor]);
  const scrollRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams({ from: range.start.toISOString(), to: range.end.toISOString(), scope });
    if (scope === 'team' && host) p.set('host', host);
    const res = await fetch(`/api/calendar/meetings?${p.toString()}`);
    if (!res.ok) {
      toast.error(t('loadFailed'));
      setLoading(false);
      return;
    }
    const body = (await res.json()) as {
      meetings: CalendarMeeting[];
      hosts: CalendarHost[];
      busy?: { start: string; end: string; title: string | null }[];
    };
    setMeetings(body.meetings);
    // Keep an open meeting in step (e.g. a request answered elsewhere).
    setSelected((s) => (s ? (body.meetings.find((x) => x.id === s.id) ?? s) : s));
    setBusy(body.busy ?? []);
    setHosts(body.hosts);
    setLoading(false);
  }, [range, scope, host, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live: a booking made on the public page shows up without a reload.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('calendar-meetings')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings' }, () => void load())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load]);

  useEffect(() => {
    if ((view === 'week' || view === 'day') && scrollRef.current) scrollRef.current.scrollTop = HOUR_PX * 8 - 8;
  }, [view]);

  const visible = useMemo(
    () => meetings.filter((m) => showCancelled || (m.status !== 'cancelled' && m.status !== 'declined')),
    [meetings, showCancelled],
  );
  const hostName = useCallback((id: string) => hosts.find((h) => h.id === id)?.name ?? '', [hosts]);

  const step = (dir: 1 | -1) => {
    setCursor((c) =>
      view === 'month' ? addMonths(c, dir) : view === 'week' ? addWeeks(c, dir) : view === 'day' ? addDays(c, dir) : addDays(c, 30 * dir),
    );
  };

  const title =
    view === 'month'
      ? format(cursor, 'LLLL yyyy', { locale: dateLocale })
      : view === 'day'
        ? format(cursor, 'EEEE, d LLLL yyyy', { locale: dateLocale })
        : `${format(range.start, 'd LLL', { locale: dateLocale })} – ${format(addDays(range.end, -1), 'd LLL yyyy', { locale: dateLocale })}`;

  const onSaved = (m: CalendarMeeting) => {
    setMeetings((list) => {
      const others = list.filter((x) => x.id !== m.id);
      return [...others, m].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    });
    setSelected((s) => (s?.id === m.id ? m : s));
  };

  const chip = (m: CalendarMeeting, compact = false) => (
    <button
      key={m.id}
      type="button"
      onClick={() => setSelected(m)}
      className={cn(
        'w-full truncate rounded px-1.5 py-0.5 text-left text-xs font-medium',
        m.status === 'cancelled' && 'line-through opacity-60',
        m.status === 'requested' && 'border border-dashed border-current',
      )}
      style={{ backgroundColor: `${hostColor(m.host_user_id)}1f`, color: hostColor(m.host_user_id) }}
      title={m.title}
    >
      {!compact && <span className="mr-1 tabular-nums">{format(new Date(m.starts_at), 'HH:mm')}</span>}
      {m.title}
    </button>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem-env(safe-area-inset-top)-2rem)] flex-col sm:h-[calc(100dvh-3.5rem-env(safe-area-inset-top)-3rem)]">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h1 className="mr-2 flex items-center gap-2 text-xl font-bold tracking-tight text-foreground">
          <CalendarDays className="size-5 text-primary" /> {t('title')}
        </h1>
        <Button variant="outline" size="sm" onClick={() => setCursor(new Date())}>
          {t('today')}
        </Button>
        <div className="flex">
          <Button variant="ghost" size="icon-sm" aria-label={t('previous')} onClick={() => step(-1)}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t('next')} onClick={() => step(1)}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{title}</p>
        {loading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        <select className={SELECT} value={view} onChange={(e) => setView(e.target.value as View)} aria-label={t('view')}>
          <option value="month">{t('viewMonth')}</option>
          <option value="week">{t('viewWeek')}</option>
          <option value="day">{t('viewDay')}</option>
          <option value="list">{t('viewList')}</option>
        </select>
        <select
          className={SELECT}
          value={scope === 'mine' ? 'mine' : host || 'team'}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'mine') {
              setScope('mine');
              setHost('');
            } else {
              setScope('team');
              setHost(v === 'team' ? '' : v);
            }
          }}
          aria-label={t('whose')}
        >
          <option value="mine">{t('scopeMine')}</option>
          <option value="team">{t('scopeTeam')}</option>
          {hosts.map((h) => (
            <option key={h.id} value={h.id}>
              {h.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />
          {t('showCancelled')}
        </label>
        {canEdit && (
          <>
            <Link href="/settings?tab=booking" className="hidden items-center gap-1 text-xs text-primary sm:flex">
              <Link2 className="size-3.5" /> {t('myBookingPage')}
            </Link>
            <Button size="sm" onClick={() => setNewAt(new Date())}>
              <Plus className="size-4" /> {t('newMeeting')}
            </Button>
          </>
        )}
      </div>

      <WaitingRequests onOpen={setSelected} hostName={hostName} canAnswer={canEdit} />

      <TodayCard
        onOpen={(id) => {
          const m = meetings.find((x) => x.id === id);
          if (m) setSelected(m);
          else {
            setView('day');
            setCursor(new Date());
          }
        }}
      />

      <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-card">
        {view === 'month' && (
          <div className="flex h-full flex-col">
            <div className="grid grid-cols-7 border-b border-border text-center text-xs text-muted-foreground">
              {Array.from({ length: 7 }, (_, i) => (
                <div key={i} className="py-2">
                  {format(addDays(range.start, i), 'EEE', { locale: dateLocale })}
                </div>
              ))}
            </div>
            <div className="grid flex-1 auto-rows-fr grid-cols-7 overflow-y-auto">
              {Array.from({ length: Math.round((range.end.getTime() - range.start.getTime()) / 86400000) }, (_, i) => {
                const d = addDays(range.start, i);
                const dayMeetings = visible.filter((m) => isSameDay(new Date(m.starts_at), d));
                return (
                  <div
                    key={i}
                    className={cn(
                      'min-h-20 border-r border-b border-border p-1',
                      !isSameMonth(d, cursor) && 'bg-muted/40',
                    )}
                    onDoubleClick={() => canEdit && setNewAt(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10))}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCursor(d);
                        setView('day');
                      }}
                      className={cn(
                        'mb-1 flex size-6 items-center justify-center rounded-full text-xs',
                        isToday(d) ? 'bg-primary font-semibold text-primary-foreground' : 'text-muted-foreground hover:bg-muted',
                      )}
                    >
                      {format(d, 'd')}
                    </button>
                    <div className="space-y-0.5">
                      {dayMeetings.slice(0, 3).map((m) => chip(m))}
                      {dayMeetings.length > 3 && (
                        <button
                          type="button"
                          className="px-1 text-[11px] text-muted-foreground hover:underline"
                          onClick={() => {
                            setCursor(d);
                            setView('day');
                          }}
                        >
                          {t('more', { n: dayMeetings.length - 3 })}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {(view === 'week' || view === 'day') && (
          <div className="flex h-full flex-col">
            <div className="flex border-b border-border">
              <div className="w-12 shrink-0" />
              {Array.from({ length: view === 'week' ? 7 : 1 }, (_, i) => {
                const d = addDays(range.start, i);
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      setCursor(d);
                      setView('day');
                    }}
                    className="flex-1 py-2 text-center text-xs text-muted-foreground"
                  >
                    {format(d, 'EEE', { locale: dateLocale })}{' '}
                    <span className={cn('ml-0.5 inline-flex size-6 items-center justify-center rounded-full text-sm', isToday(d) && 'bg-primary text-primary-foreground')}>
                      {format(d, 'd')}
                    </span>
                  </button>
                );
              })}
            </div>
            <div ref={scrollRef} className="relative flex flex-1 overflow-y-auto">
              <div className="w-12 shrink-0">
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h} style={{ height: HOUR_PX }} className="pr-1 text-right text-[10px] text-muted-foreground">
                    {h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}
                  </div>
                ))}
              </div>
              {Array.from({ length: view === 'week' ? 7 : 1 }, (_, i) => {
                const d = addDays(range.start, i);
                const dayStart = d.getTime();
                const dayEnd = addDays(d, 1).getTime();
                const items = visible
                  .map((m) => ({ m, start: Math.max(Date.parse(m.starts_at), dayStart), end: Math.min(Date.parse(m.ends_at), dayEnd) }))
                  .filter((x) => x.end > x.start);
                const lanes = layoutLanes(items.map((x) => ({ id: x.m.id, start: x.start, end: x.end })));
                const nowTop = isToday(d) ? ((Date.now() - dayStart) / 3600000) * HOUR_PX : null;
                return (
                  <div
                    key={i}
                    className="relative flex-1 border-l border-border"
                    style={{ height: HOUR_PX * 24 }}
                    onDoubleClick={(e) => {
                      if (!canEdit) return;
                      const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                      const minutes = Math.floor(((e.clientY - rect.top) / HOUR_PX) * 2) * 30;
                      setNewAt(new Date(dayStart + minutes * 60000));
                    }}
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <div key={h} style={{ top: h * HOUR_PX, height: HOUR_PX }} className="absolute inset-x-0 border-t border-border/60" />
                    ))}
                    {nowTop !== null && <div className="absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: nowTop }} />}
                    {busy.map((b, bi) => {
                      const bs = Math.max(Date.parse(b.start), dayStart);
                      const be = Math.min(Date.parse(b.end), dayEnd);
                      if (be <= bs) return null;
                      return (
                        <div
                          key={`busy-${bi}`}
                          title={b.title ? `${t('busy')}: ${b.title}` : t('busy')}
                          className="absolute inset-x-0.5 overflow-hidden rounded-sm border border-dashed border-muted-foreground/30 bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,var(--color-muted)_4px,var(--color-muted)_8px)] px-1 text-[10px] leading-tight text-muted-foreground"
                          style={{ top: ((bs - dayStart) / 3600000) * HOUR_PX, height: Math.max(((be - bs) / 3600000) * HOUR_PX, 12) }}
                        >
                          {b.title ?? t('busy')}
                        </div>
                      );
                    })}
                    {items.map(({ m, start, end }) => {
                      const l = lanes.get(m.id) ?? { lane: 0, lanes: 1 };
                      const color = hostColor(m.host_user_id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSelected(m)}
                          className={cn(
                            'absolute overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left text-xs',
                            m.status === 'cancelled' && 'line-through opacity-60',
                          )}
                          style={{
                            top: ((start - dayStart) / 3600000) * HOUR_PX,
                            height: Math.max(18, ((end - start) / 3600000) * HOUR_PX - 2),
                            left: `calc(${(l.lane / l.lanes) * 100}% + 2px)`,
                            width: `calc(${100 / l.lanes}% - 4px)`,
                            backgroundColor: `${color}1f`,
                            borderColor: color,
                            color,
                          }}
                        >
                          <span className="block truncate font-medium">{m.title}</span>
                          <span className="block truncate opacity-80">
                            {format(new Date(m.starts_at), 'HH:mm')}–{format(new Date(m.ends_at), 'HH:mm')}
                            {scope === 'team' ? ` · ${hostName(m.host_user_id)}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {view === 'list' && (
          <div className="h-full overflow-y-auto p-2">
            {visible.length === 0 && !loading ? (
              <p className="p-6 text-center text-sm text-muted-foreground">{t('noMeetings')}</p>
            ) : (
              Object.entries(
                visible.reduce<Record<string, CalendarMeeting[]>>((acc, m) => {
                  const k = format(new Date(m.starts_at), 'yyyy-MM-dd');
                  (acc[k] ??= []).push(m);
                  return acc;
                }, {}),
              ).map(([day, list]) => (
                <div key={day} className="mb-3">
                  <p className="sticky top-0 bg-card px-2 py-1 text-xs font-semibold text-muted-foreground">
                    {format(new Date(`${day}T00:00:00`), 'EEEE, d LLLL', { locale: dateLocale })}
                  </p>
                  {list.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelected(m)}
                      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted"
                    >
                      <span className="w-24 shrink-0 text-sm tabular-nums text-muted-foreground">
                        {format(new Date(m.starts_at), 'HH:mm')}–{format(new Date(m.ends_at), 'HH:mm')}
                      </span>
                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: hostColor(m.host_user_id) }} />
                      <span className={cn('min-w-0 flex-1 truncate text-sm text-foreground', m.status === 'cancelled' && 'line-through opacity-60')}>
                        {m.title}
                      </span>
                      {scope === 'team' && <span className="hidden text-xs text-muted-foreground sm:block">{hostName(m.host_user_id)}</span>}
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <MeetingDetailSheet
        meeting={selected}
        hostName={selected ? hostName(selected.host_user_id) : ''}
        onClose={() => setSelected(null)}
        onSaved={onSaved}
      />
      <NewMeetingDialog at={newAt} onClose={() => setNewAt(null)} onCreated={onSaved} />
    </div>
  );
}
