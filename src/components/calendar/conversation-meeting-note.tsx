'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { AlertTriangle, CalendarCheck, Loader2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { getDateLocale } from '@/i18n/date-locale';
import { RequestActions } from './request-actions';
import type { CalendarMeeting } from './types';

interface Notice {
  kind: string;
  status: 'pending' | 'sent' | 'skipped' | 'failed';
  channel: 'whatsapp' | 'messenger' | null;
  detail: string | null;
  created_at: string;
}

/** "confirmation" | "reminder" | "rescheduled" | "cancelled" from a kind. */
const noticeKind = (kind: string) =>
  kind.split(':')[0] as 'confirmation' | 'reminder' | 'rescheduled' | 'cancelled' | 'requested' | 'accepted' | 'declined';

async function fetchNote(contactId: string): Promise<{ meeting: CalendarMeeting | null; notice: Notice | null } | null> {
  try {
    const res = await fetch(`/api/calendar/meetings?contact_id=${encodeURIComponent(contactId)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { meetings: CalendarMeeting[]; notices?: Record<string, Notice[]> };
    const now = Date.now();
    const next = (data.meetings ?? []).find((m) => (m.status === 'scheduled' || m.status === 'requested') && Date.parse(m.ends_at) > now) ?? null;
    const list = next ? (data.notices?.[next.id] ?? []) : [];
    return { meeting: next, notice: list.length ? list[list.length - 1] : null };
  } catch {
    return null;
  }
}

/**
 * A system note in the chat: this customer's next meeting, and whether
 * the confirmation / reminder reached them (or why not).
 */
export function ConversationMeetingNote({ contactId }: { contactId: string }) {
  const t = useTranslations('MeetingNote');
  const dateLocale = getDateLocale(useLocale());
  const [meeting, setMeeting] = useState<CalendarMeeting | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(() => {
    fetchNote(contactId).then((r) => {
      if (!r) return;
      setMeeting(r.meeting);
      setNotice(r.notice);
    });
  }, [contactId]);

  useEffect(() => {
    let live = true;
    fetchNote(contactId).then((r) => {
      if (!live || !r) return;
      setMeeting(r.meeting);
      setNotice(r.notice);
    });
    const supabase = createClient();
    const channel = supabase
      .channel(`meeting-note-${contactId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meetings', filter: `contact_id=eq.${contactId}` }, () => {
        load();
        // The confirmation is sent just after the booking is saved.
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(load, 6000);
      })
      .subscribe();
    return () => {
      live = false;
      if (timer.current) clearTimeout(timer.current);
      supabase.removeChannel(channel);
    };
  }, [contactId, load]);

  if (!meeting) return null;
  const k = notice ? noticeKind(notice.kind) : null;
  const channel = notice?.channel === 'messenger' ? 'Messenger' : 'WhatsApp';
  const problem = notice && (notice.status === 'skipped' || notice.status === 'failed');

  return (
    <div className="mx-3 mb-2 flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
      <CalendarCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <Link href="/calendar" className="block truncate font-medium text-foreground hover:underline">
          {meeting.status === 'requested' && <span className="mr-1 text-amber-600 dark:text-amber-400">{t('request')}</span>}
          {meeting.title} · {format(new Date(meeting.starts_at), 'EEE d LLL, HH:mm', { locale: dateLocale })}
        </Link>
        {notice && k && (
          <p className={problem ? 'flex items-center gap-1 text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}>
            {notice.status === 'pending' && <Loader2 className="h-3 w-3 animate-spin" />}
            {problem && <AlertTriangle className="h-3 w-3 shrink-0" />}
            <span className="truncate">
              {notice.status === 'sent'
                ? t(`sent_${k}`, { channel })
                : notice.status === 'pending'
                  ? t('sending')
                  : t(`notSent_${k}`, { reason: notice.detail ?? '' })}
            </span>
          </p>
        )}
        {meeting.status === 'requested' && (
          <div className="mt-1.5">
            <RequestActions meeting={meeting} compact onDone={() => load()} />
          </div>
        )}
      </div>
    </div>
  );
}
