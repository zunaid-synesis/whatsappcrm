'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { CalendarMeeting } from './types';

interface Props {
  at: Date | null;
  onClose: () => void;
  onCreated: (m: CalendarMeeting) => void;
}

export function NewMeetingDialog({ at, onClose, onCreated }: Props) {
  return (
    <Dialog open={!!at} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{at ? <Form key={at.getTime()} at={at} onClose={onClose} onCreated={onCreated} /> : null}</DialogContent>
    </Dialog>
  );
}

function roundUp(d: Date): Date {
  const r = new Date(d);
  r.setSeconds(0, 0);
  const m = r.getMinutes();
  if (m % 30) r.setMinutes(m + (30 - (m % 30)));
  return r;
}

function Form({ at, onClose, onCreated }: { at: Date; onClose: () => void; onCreated: (m: CalendarMeeting) => void }) {
  const t = useTranslations('Calendar');
  const start = roundUp(at);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(format(start, 'yyyy-MM-dd'));
  const [time, setTime] = useState(format(start, 'HH:mm'));
  const [duration, setDuration] = useState(30);
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const s = new Date(`${date}T${time}:00`);
    if (Number.isNaN(s.getTime())) return;
    setBusy(true);
    try {
      const res = await fetch('/api/calendar/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          starts_at: s.toISOString(),
          ends_at: new Date(s.getTime() + duration * 60000).toISOString(),
          meeting_url: url || null,
          notes: notes || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { meeting?: CalendarMeeting; error?: string };
      if (!res.ok || !body.meeting) throw new Error(body.error ?? t('saveFailed'));
      onCreated(body.meeting);
      toast.success(t('created'));
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <DialogHeader>
        <DialogTitle>{t('newMeeting')}</DialogTitle>
      </DialogHeader>
      <label className="block text-sm">
        <span className="font-medium text-foreground">{t('fieldTitle')}</span>
        <Input className="mt-1" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-3 block text-sm sm:col-span-1">
          <span className="font-medium text-foreground">{t('fieldDate')}</span>
          <Input className="mt-1" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-foreground">{t('fieldTime')}</span>
          <Input className="mt-1" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-foreground">{t('fieldDuration')}</span>
          <select
            className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 text-sm"
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
          >
            {[15, 30, 45, 60, 90, 120].map((d) => (
              <option key={d} value={d}>
                {t('minutesShort', { n: d })}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block text-sm">
        <span className="font-medium text-foreground">{t('fieldLink')}</span>
        <Input className="mt-1" type="url" placeholder="https://" maxLength={500} value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label className="block text-sm">
        <span className="font-medium text-foreground">{t('internalNotes')}</span>
        <textarea
          className="mt-1 min-h-16 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
          maxLength={4000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </label>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          {t('create')}
        </Button>
      </DialogFooter>
    </form>
  );
}
