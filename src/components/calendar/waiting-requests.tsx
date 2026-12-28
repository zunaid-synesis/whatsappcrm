'use client';

import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import { AlertTriangle, Hourglass } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';

import { createClient } from '@/lib/supabase/client';
import { getDateLocale } from '@/i18n/date-locale';
import { RequestActions } from './request-actions';
import type { CalendarMeeting } from './types';

interface Notice {
  kind: string;
  status: string;
  detail: string | null;
}

/** Demo requests still waiting for an answer, at the top of the Calendar page. */
export function WaitingRequests({
  onOpen,
  hostName,
  canAnswer,
}: {
  onOpen: (m: CalendarMeeting) => void;
  hostName: (id: string) => string;
  canAnswer: boolean;
}) {
  const t = useTranslations('Requests');
  const dateLocale = getDateLocale(useLocale());
  const params = useSearchParams();
  const [list, setList] = useState<CalendarMeeting[]>([]);
  const [notices, setNotices] = useState<Record<string, Notice[]>>({});
  const [openedFromLink, setOpenedFromLink] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/calendar/meetings?requested=1');
    if (!res.ok) return;
    const body = (await res.json()) as { meetings: CalendarMeeting[]; notices?: Record<string, Notice[]> };
    setList(body.meetings ?? []);
    setNotices(body.notices ?? {});
  }, []);

  useEffect(() => {
    queueMicrotask(() => void load());
    const supabase = createClient();
    const channel = supabase
      .channel('calendar-requests')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings' }, () => void load())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load]);

  // A push alert links to /calendar?meeting=<id>: open that request once.
  useEffect(() => {
    const id = params.get('meeting');
    if (!id || openedFromLink) return;
    const m = list.find((x) => x.id === id);
    if (m) {
      queueMicrotask(() => {
        setOpenedFromLink(true);
        onOpen(m);
      });
    }
  }, [params, list, openedFromLink, onOpen]);

  if (!list.length) return null;

  return (
    <section className="mb-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Hourglass className="size-4 text-amber-600" /> {t('waitingTitle', { count: list.length })}
      </h2>
      <ul className="space-y-2">
        {list.map((m) => {
          const req = (notices[m.id] ?? []).find((n) => n.kind === 'requested');
          const notTold = req && (req.status === 'skipped' || req.status === 'failed');
          return (
            <li key={m.id} className="flex flex-col gap-2 rounded-lg bg-background p-2 sm:flex-row sm:items-center">
              <button type="button" onClick={() => onOpen(m)} className="min-w-0 flex-1 text-left">
                <p className="truncate text-sm font-medium text-foreground">{m.title}</p>
                <p className="text-xs text-muted-foreground">
                  {format(new Date(m.starts_at), 'EEE d LLL, HH:mm', { locale: dateLocale })}
                  {hostName(m.host_user_id) && ` · ${hostName(m.host_user_id)}`}
                </p>
                {notTold && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="size-3 shrink-0" />
                    <span className="truncate">{t('notNotified', { reason: req.detail ?? t('noReason') })}</span>
                  </p>
                )}
              </button>
              {canAnswer && <RequestActions meeting={m} compact onDone={() => void load()} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
