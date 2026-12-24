'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { CalendarDays } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import type { CalendarMeeting } from './types';

/** A contact's upcoming (and most recent) meetings, for the chat and contact panels. */
export function ContactMeetings({ contactId, className }: { contactId: string; className?: string }) {
  const t = useTranslations('Calendar');
  const dateLocale = getDateLocale(useLocale());
  const [meetings, setMeetings] = useState<CalendarMeeting[] | null>(null);
  // When the list was loaded: "upcoming" is judged against this.
  const [loadedAt, setLoadedAt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/calendar/meetings?contact_id=${encodeURIComponent(contactId)}`)
      .then((r) => (r.ok ? r.json() : { meetings: [] }))
      .then((d: { meetings: CalendarMeeting[] }) => {
        if (cancelled) return;
        setLoadedAt(Date.now());
        setMeetings(d.meetings ?? []);
      })
      .catch(() => !cancelled && setMeetings([]));
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (!meetings || meetings.length === 0) return null;
  const upcoming = meetings.filter((m) => Date.parse(m.ends_at) >= loadedAt && m.status === 'scheduled');
  const past = meetings.filter((m) => !upcoming.includes(m)).slice(-2).reverse();
  const shown = [...upcoming.slice(0, 3), ...past];

  return (
    <div className={className}>
      <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
        <CalendarDays className="h-3 w-3" />
        {t('contactMeetings')}
      </div>
      <ul className="mt-2 space-y-1">
        {shown.map((m) => (
          <li key={m.id}>
            <Link
              href="/calendar"
              className={cn(
                'block rounded-lg px-3 py-2 text-sm transition-colors hover:bg-muted',
                m.status === 'cancelled' && 'line-through opacity-60',
              )}
            >
              <span className="block truncate text-foreground">{m.title}</span>
              <span className="block text-xs text-muted-foreground">
                {format(new Date(m.starts_at), 'EEE d LLL, HH:mm', { locale: dateLocale })}
                {upcoming.includes(m) ? '' : ` · ${t(`status_${m.status}`)}`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
