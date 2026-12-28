'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CircleX, Clock, Hourglass, Loader2, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { BookingWidget } from './booking-widget';

interface Data {
  meeting: {
    title: string;
    starts_at: string;
    ends_at: string;
    status: string;
    meeting_url: string | null;
    guest_name: string | null;
    host_name: string;
  };
  reschedule: { page_slug: string; type_slug: string; duration_min: number } | null;
}

/** The guest's own page for a booking: see it, cancel it, or move it. */
export function ManageBooking({ token }: { token: string }) {
  const t = useTranslations('Booking');
  const [data, setData] = useState<Data | null>(null);
  const [missing, setMissing] = useState(false);
  const [mode, setMode] = useState<'view' | 'cancel' | 'reschedule'>('view');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/book/manage/${encodeURIComponent(token)}`);
    if (!res.ok) {
      setMissing(true);
      return;
    }
    setData((await res.json()) as Data);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  if (missing) {
    return <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">{t('manageNotFound')}</div>;
  }
  if (!data) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const m = data.meeting;
  const fmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const cancelled = m.status === 'cancelled' || m.status === 'declined';
  const pending = m.status === 'requested';

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/book/manage/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', reason }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? t('genericError'));
      setMessage(pending ? t('withdrawnMsg') : t('cancelledMsg'));
      setMode('view');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
      <div>
        <h1 className="text-xl font-semibold text-foreground">{m.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('withHost', { host: m.host_name })}</p>
      </div>
      <div className="space-y-1.5 text-sm">
        <p className={`flex items-center gap-2 ${cancelled ? 'text-muted-foreground line-through' : 'text-foreground'}`}>
          <Clock className="size-4" /> {fmt.format(new Date(m.starts_at))} – {timeOnly.format(new Date(m.ends_at))}
        </p>
        {m.meeting_url && !cancelled && (
          <a href={m.meeting_url} target="_blank" rel="noreferrer" className="flex items-center gap-2 break-all text-primary underline">
            <Video className="size-4 shrink-0" /> {m.meeting_url}
          </a>
        )}
        {pending && (
          <p className="flex items-center gap-2 font-medium text-amber-600 dark:text-amber-400">
            <Hourglass className="size-4" /> {t('statusRequested')}
          </p>
        )}
        {m.status === 'cancelled' && <p className="font-medium text-destructive">{t('statusCancelled')}</p>}
        {m.status === 'declined' && <p className="font-medium text-destructive">{t('statusDeclined')}</p>}
      </div>
      {message && <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">{message}</p>}

      {(m.status === 'scheduled' || pending) && mode === 'view' && (
        <div className="flex flex-wrap gap-2">
          {data.reschedule && (
            <Button variant="outline" onClick={() => setMode('reschedule')}>
              <CalendarClock className="size-4" /> {t('reschedule')}
            </Button>
          )}
          <Button variant="destructive" onClick={() => setMode('cancel')}>
            <CircleX className="size-4" /> {pending ? t('withdrawRequest') : t('cancelMeeting')}
          </Button>
        </div>
      )}

      {mode === 'cancel' && (
        <div className="space-y-3 rounded-lg border border-border p-4">
          <label className="block text-sm">
            <span className="font-medium text-foreground">{t('cancelReason')}</span>
            <textarea
              className="mt-1 min-h-20 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button variant="destructive" onClick={() => void cancel()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              {pending ? t('confirmWithdraw') : t('confirmCancel')}
            </Button>
            <Button variant="ghost" onClick={() => setMode('view')}>
              {t('keepMeeting')}
            </Button>
          </div>
        </div>
      )}

      {mode === 'reschedule' && data.reschedule && (
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-foreground">{t('pickNewTime')}</p>
            <Button variant="ghost" size="sm" onClick={() => setMode('view')}>
              {t('back')}
            </Button>
          </div>
          <BookingWidget
            pageSlug={data.reschedule.page_slug}
            hostName={m.host_name}
            type={{
              slug: data.reschedule.type_slug,
              name: m.title,
              description: null,
              duration_min: data.reschedule.duration_min,
              require_email: false,
              ask_company: false,
            }}
            reschedule={{
              token,
              onDone: () => {
                setMessage(t('rescheduledMsg'));
                setMode('view');
                void load();
              },
            }}
          />
        </div>
      )}
    </div>
  );
}
