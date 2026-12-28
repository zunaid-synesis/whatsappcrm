'use client';

import { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { CalendarMeeting } from './types';

interface Notice {
  status: 'sent' | 'skipped' | 'failed' | 'duplicate' | 'none';
  detail: string | null;
}

/**
 * Accept / Decline for a demo request. Sends the start time the host is
 * looking at, so a request the customer moved in the meantime isn't
 * accepted by mistake. Warns when the customer could not be told.
 */
export function RequestActions({
  meeting,
  onDone,
  compact = false,
}: {
  meeting: CalendarMeeting;
  onDone: (m: CalendarMeeting | null) => void;
  compact?: boolean;
}) {
  const t = useTranslations('Requests');
  const [mode, setMode] = useState<'idle' | 'accept' | 'decline'>('idle');
  const [link, setLink] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async (action: 'accept' | 'decline') => {
    setBusy(true);
    try {
      const res = await fetch(`/api/calendar/meetings/${meeting.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'accept'
            ? { action, seen_starts_at: meeting.starts_at, meeting_url: link.trim() || undefined }
            : { action, reason: reason.trim() || undefined },
        ),
      });
      const data = (await res.json().catch(() => ({}))) as {
        meeting?: CalendarMeeting;
        notice?: Notice;
        error?: string;
        reason?: string;
      };
      if (!res.ok) {
        if (data.reason === 'no_link') setMode('accept');
        // Moved or already answered: show the latest state.
        if (data.reason === 'moved' || res.status === 409) onDone(null);
        throw new Error(data.error ?? t('failed'));
      }
      toast.success(action === 'accept' ? t('accepted') : t('declined'));
      if (data.notice && (data.notice.status === 'skipped' || data.notice.status === 'failed')) {
        toast.warning(t('notNotified', { reason: data.notice.detail ?? t('noReason') }), { duration: 12000 });
      }
      setMode('idle');
      onDone(data.meeting ?? null);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'accept') {
    return (
      <div className="space-y-2">
        <Input
          type="url"
          placeholder={t('linkPlaceholder')}
          value={link}
          maxLength={500}
          onChange={(e) => setLink(e.target.value)}
          className={compact ? 'h-7 text-xs' : undefined}
        />
        <p className="text-xs text-muted-foreground">{t('linkHint')}</p>
        <div className="flex gap-2">
          <Button size={compact ? 'xs' : 'sm'} disabled={busy} onClick={() => void send('accept')}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} {t('accept')}
          </Button>
          <Button size={compact ? 'xs' : 'sm'} variant="ghost" disabled={busy} onClick={() => setMode('idle')}>
            {t('back')}
          </Button>
        </div>
      </div>
    );
  }
  if (mode === 'decline') {
    return (
      <div className="space-y-2">
        <Input
          placeholder={t('reasonPlaceholder')}
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          className={compact ? 'h-7 text-xs' : undefined}
        />
        <p className="text-xs text-muted-foreground">{t('declineHint')}</p>
        <div className="flex gap-2">
          <Button size={compact ? 'xs' : 'sm'} variant="destructive" disabled={busy} onClick={() => void send('decline')}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <X className="size-3.5" />} {t('decline')}
          </Button>
          <Button size={compact ? 'xs' : 'sm'} variant="ghost" disabled={busy} onClick={() => setMode('idle')}>
            {t('back')}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <Button size={compact ? 'xs' : 'sm'} disabled={busy} onClick={() => (meeting.meeting_url ? void send('accept') : setMode('accept'))}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} {t('accept')}
      </Button>
      <Button size={compact ? 'xs' : 'sm'} variant="outline" disabled={busy} onClick={() => setMode('decline')}>
        <X className="size-3.5" /> {t('decline')}
      </Button>
    </div>
  );
}
