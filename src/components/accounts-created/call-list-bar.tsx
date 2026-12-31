'use client';

import { useEffect } from 'react';
import { ExternalLink, ListOrdered, SkipForward, Square } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { CallButton } from '@/components/calling/call-button';
import { useCalling } from '@/hooks/use-calling';
import { CALL_LOGGED_EVENT } from '@/lib/calls/pending';
import type { CallListItem } from '@/lib/accounts-created/server';

export interface CallList {
  items: CallListItem[];
  index: number;
  /** The call made to the current person, once started. */
  callId: string | null;
}

const KEY = 'wacrm:accounts-call-list';

export function loadCallList(): CallList | null {
  try {
    const q = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as CallList | null;
    return q && Array.isArray(q.items) && q.index < q.items.length ? q : null;
  } catch {
    return null;
  }
}

export function saveCallList(q: CallList | null): void {
  try {
    if (q) window.sessionStorage.setItem(KEY, JSON.stringify(q));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // Private mode: the list lasts until the page is left.
  }
}

/** Moves to the next person, or ends the list after the last one. */
export function nextInList(q: CallList): CallList | null {
  return q.index + 1 >= q.items.length ? null : { ...q, index: q.index + 1, callId: null };
}

/**
 * Calling everyone in Accounts created, one person at a time. Saving the
 * after-call card (or skipping it) moves on to the next person.
 */
export function CallListBar({ list, onChange, onOpen }: { list: CallList; onChange: (q: CallList | null) => void; onOpen: (appUserId: string) => void }) {
  const t = useTranslations('Calls');
  const tA = useTranslations('AccountsCreated');
  const calling = useCalling();
  const item = list.items[list.index];

  useEffect(() => {
    if (!list.callId) return;
    const onLogged = (e: Event) => {
      if ((e as CustomEvent<{ callId: string }>).detail?.callId !== list.callId) return;
      const next = nextInList(list);
      if (!next) toast.success(tA('callListDone', { count: list.items.length }));
      onChange(next);
    };
    window.addEventListener(CALL_LOGGED_EVENT, onLogged);
    return () => window.removeEventListener(CALL_LOGGED_EVENT, onLogged);
  }, [list, onChange, tA]);

  if (!item) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 px-3 py-2">
      <ListOrdered className="size-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{t('queuePosition', { n: list.index + 1, total: list.items.length })}</p>
        <p className="truncate text-sm font-medium">
          {item.name || item.email || item.phone}
          <span className="font-normal text-muted-foreground"> · {item.phone}</span>
        </p>
        {calling && !calling.calling.enabled && <p className="text-xs text-amber-600">{t('callingOff')}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <CallButton
          key={item.id}
          appUserId={item.id}
          phone={item.phone}
          variant="label"
          className="bg-primary text-primary-foreground hover:bg-primary/90"
          onCalled={(callId) => onChange({ ...list, callId })}
        />
        <Button variant="ghost" size="sm" onClick={() => onOpen(item.id)}>
          <ExternalLink className="size-4" /> {t('openLead')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChange(nextInList(list))}>
          <SkipForward className="size-4" /> {t('queueSkip')}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
          <Square className="size-4" /> {t('queueStop')}
        </Button>
      </div>
    </div>
  );
}
