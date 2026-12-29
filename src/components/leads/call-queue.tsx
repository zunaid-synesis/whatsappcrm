'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ExternalLink, Headset, ListOrdered, SkipForward, Square } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { CallButton } from '@/components/calling/call-button';
import { useCalling } from '@/hooks/use-calling';
import { CALL_LOGGED_EVENT } from '@/lib/calls/pending';

export interface QueueItem {
  id: string;
  contact_id: string;
  name: string | null;
  phone: string;
  company: string | null;
}

export interface Queue {
  items: QueueItem[];
  index: number;
}

const KEY = 'wacrm:call-queue';

export function loadQueue(): Queue | null {
  try {
    const q = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as Queue | null;
    return q && Array.isArray(q.items) && q.index < q.items.length ? q : null;
  } catch {
    return null;
  }
}

export function saveQueue(q: Queue | null): void {
  try {
    if (q) window.sessionStorage.setItem(KEY, JSON.stringify(q));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/**
 * The calling list: one lead at a time. Logging the call (or skipping
 * the after-call card) moves on to the next lead.
 */
export function CallQueueBar({ queue, onChange, onOpen }: { queue: Queue; onChange: (q: Queue | null) => void; onOpen: (leadId: string) => void }) {
  const t = useTranslations('Calls');
  const calling = useCalling();
  const item = queue.items[queue.index];

  useEffect(() => {
    const next = () => {
      if (queue.index + 1 >= queue.items.length) {
        toast.success(t('queueDone', { count: queue.items.length }));
        onChange(null);
      } else onChange({ ...queue, index: queue.index + 1 });
    };
    const onLogged = (e: Event) => {
      if ((e as CustomEvent<{ leadId: string | null }>).detail?.leadId === item?.id) next();
    };
    window.addEventListener(CALL_LOGGED_EVENT, onLogged);
    return () => window.removeEventListener(CALL_LOGGED_EVENT, onLogged);
  }, [item?.id, onChange, queue, t]);

  if (!item) return null;
  const skip = () => {
    if (queue.index + 1 >= queue.items.length) onChange(null);
    else onChange({ ...queue, index: queue.index + 1 });
  };

  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 px-3 py-2">
      <ListOrdered className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{t('queuePosition', { n: queue.index + 1, total: queue.items.length })}</p>
        <p className="truncate text-sm font-medium">
          {item.name || item.phone}
          <span className="font-normal text-muted-foreground">
            {item.company ? ` · ${item.company}` : ''} · {item.phone}
          </span>
        </p>
        {calling && !calling.calling.enabled && <p className="text-xs text-amber-600">{t('callingOff')}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <CallButton key={item.id} contactId={item.contact_id} phone={item.phone} leadId={item.id} variant="label" className="bg-primary text-primary-foreground hover:bg-primary/90" />
        <Button variant="ghost" size="sm" onClick={() => onOpen(item.id)}>
          <ExternalLink className="size-4" /> {t('openLead')}
        </Button>
        <Link href={`/leads/${item.id}/call`} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
          <Headset className="size-4" /> {t('callScreen')}
        </Link>
        <Button variant="ghost" size="sm" onClick={skip}>
          <SkipForward className="size-4" /> {t('queueSkip')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
          <Square className="size-4" /> {t('queueStop')}
        </Button>
      </div>
    </div>
  );
}
