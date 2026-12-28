'use client';

import { useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { Building2, CheckCircle2, Clock, Copy, Loader2, Mail, MessageSquare, Phone, RotateCcw, UserX, Video, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { getDateLocale } from '@/i18n/date-locale';
import { RequestActions } from './request-actions';
import type { CalendarMeeting } from './types';

interface Props {
  meeting: CalendarMeeting | null;
  hostName: string;
  onClose: () => void;
  onSaved: (m: CalendarMeeting) => void;
}

export function MeetingDetailSheet({ meeting, hostName, onClose, onSaved }: Props) {
  return (
    <Sheet open={!!meeting} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
        {meeting ? <Detail key={meeting.id} meeting={meeting} hostName={hostName} onSaved={onSaved} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Detail({ meeting: m, hostName, onSaved }: { meeting: CalendarMeeting; hostName: string; onSaved: (m: CalendarMeeting) => void }) {
  const t = useTranslations('Calendar');
  const dateLocale = getDateLocale(useLocale());
  const [notes, setNotes] = useState(m.notes ?? '');
  const [busy, setBusy] = useState<string | null>(null);

  const patch = async (body: Record<string, unknown>, key: string) => {
    setBusy(key);
    try {
      const res = await fetch(`/api/calendar/meetings/${m.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { meeting?: CalendarMeeting; error?: string };
      if (!res.ok || !data.meeting) throw new Error(data.error ?? t('saveFailed'));
      onSaved(data.meeting);
      toast.success(t('saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const guestName = m.contact?.name || m.guest_name;
  const phone = m.guest_phone || m.contact?.phone;
  const email = m.guest_email || m.contact?.email;
  const company = m.answers?.company || m.contact?.company;
  const statusVariant = m.status === 'scheduled' ? 'default' : m.status === 'completed' ? 'secondary' : m.status === 'declined' ? 'destructive' : 'outline';
  const pending = m.status === 'requested';

  return (
    <div className="flex flex-col gap-5 px-4 pb-6">
      <SheetHeader className="px-0">
        <SheetTitle className="pr-8 text-lg">{m.title}</SheetTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={statusVariant}>{t(`status_${m.status}`)}</Badge>
          <span className="text-xs text-muted-foreground">{t(`source_${m.source}`)}</span>
        </div>
      </SheetHeader>

      <div className="space-y-2 text-sm">
        <p className="flex items-center gap-2 text-foreground">
          <Clock className="size-4 text-muted-foreground" />
          {format(new Date(m.starts_at), 'EEE d LLL yyyy, HH:mm', { locale: dateLocale })} – {format(new Date(m.ends_at), 'HH:mm')}
        </p>
        {hostName && <p className="text-muted-foreground">{t('hostLabel', { name: hostName })}</p>}
        {m.guest_timezone && <p className="text-xs text-muted-foreground">{t('guestTimezone', { tz: m.guest_timezone })}</p>}
        {pending && <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-400">{t('requestHint')}</p>}
        {m.meeting_url && (
          <div className="flex items-center gap-2">
            <a href={m.meeting_url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 text-primary underline">
              <Video className="size-4 shrink-0" /> <span className="truncate">{m.meeting_url}</span>
            </a>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('copy')}
              onClick={() => void navigator.clipboard.writeText(m.meeting_url!).then(() => toast.success(t('copied')))}
            >
              <Copy className="size-3" />
            </Button>
          </div>
        )}
      </div>

      {(guestName || phone || email) && (
        <div className="space-y-1.5 rounded-lg border border-border p-3 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('guest')}</p>
          {guestName && <p className="font-medium text-foreground">{guestName}</p>}
          {company && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Building2 className="size-3.5" /> {company}
            </p>
          )}
          {phone && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Phone className="size-3.5" /> {phone}
            </p>
          )}
          {email && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Mail className="size-3.5" /> {email}
            </p>
          )}
          {m.answers?.notes && <p className="mt-2 whitespace-pre-line rounded bg-muted p-2 text-xs text-foreground">{m.answers.notes}</p>}
          {m.conversation_id && (
            <Link href={`/inbox?c=${m.conversation_id}`} className="mt-2 inline-flex items-center gap-1 text-xs text-primary">
              <MessageSquare className="size-3.5" /> {t('openChat')}
            </Link>
          )}
        </div>
      )}

      {m.cancel_reason && (
        <p className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">{t('cancelReason', { reason: m.cancel_reason })}</p>
      )}

      <label className="block text-sm">
        <span className="font-medium text-foreground">{t('internalNotes')}</span>
        <textarea
          className="mt-1 min-h-24 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          maxLength={4000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <Button size="sm" variant="outline" className="mt-2" disabled={busy === 'notes' || notes === (m.notes ?? '')} onClick={() => void patch({ notes }, 'notes')}>
          {busy === 'notes' && <Loader2 className="size-3.5 animate-spin" />}
          {t('saveNotes')}
        </Button>
      </label>

      {pending ? (
        <div className="border-t border-border pt-4">
          <RequestActions meeting={m} onDone={(updated) => updated && onSaved(updated)} />
        </div>
      ) : (
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        {m.status === 'scheduled' ? (
          <>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void patch({ status: 'completed' }, 'done')}>
              <CheckCircle2 className="size-4" /> {t('markDone')}
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void patch({ status: 'no_show' }, 'noshow')}>
              <UserX className="size-4" /> {t('markNoShow')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={!!busy}
              onClick={() => {
                if (window.confirm(t('confirmCancel'))) void patch({ status: 'cancelled' }, 'cancel');
              }}
            >
              <XCircle className="size-4" /> {t('cancelMeeting')}
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void patch({ status: 'scheduled' }, 'reopen')}>
            <RotateCcw className="size-4" /> {t('reopen')}
          </Button>
        )}
      </div>
      )}
    </div>
  );
}
