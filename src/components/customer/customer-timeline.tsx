'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Briefcase, CalendarDays, Flag, Loader2, Mail, MessageCircle, Phone, PhoneMissed, Pin, StickyNote, Target } from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';

import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import type { TimelineItem } from '@/lib/customer/core';
import { api, memberName } from '@/components/leads/shared';
import { CUSTOMER_CHANGED_EVENT, useMembers } from './use-customer';
import { CALL_LOGGED_EVENT } from '@/lib/calls/pending';
import { useAuth } from '@/hooks/use-auth';

const ICON = {
  messages: MessageCircle,
  call: Phone,
  note: StickyNote,
  stage: Flag,
  lead: Target,
  meeting: CalendarDays,
  deal: Briefcase,
  email: Mail,
} as const;

/** Messages, calls, notes, lead changes, meetings and deals in one list. */
export function CustomerTimeline({ contactId, onOpenConversation, limit, className }: { contactId: string; onOpenConversation?: (id: string) => void; limit?: number; className?: string }) {
  const t = useTranslations('Customer.timeline');
  const tl = useTranslations('Leads');
  const dateLocale = getDateLocale(useLocale());
  const members = useMembers();
  const { user } = useAuth();
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let alive = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const load = () =>
      api<{ items: TimelineItem[] }>(`/api/customers/${contactId}/timeline?tz=${encodeURIComponent(tz)}`, { cache: 'no-store' })
        .then((d) => alive && setItems(d.items))
        .catch(() => alive && setItems([]));
    queueMicrotask(() => setItems(null));
    void load();
    const onChange = (e: Event) => {
      const id = (e as CustomEvent<{ contactId?: string }>).detail?.contactId;
      if (!id || id === contactId) void load();
    };
    window.addEventListener(CUSTOMER_CHANGED_EVENT, onChange);
    window.addEventListener(CALL_LOGGED_EVENT, onChange);
    return () => {
      alive = false;
      window.removeEventListener(CUSTOMER_CHANGED_EVENT, onChange);
      window.removeEventListener(CALL_LOGGED_EVENT, onChange);
    };
  }, [contactId]);

  if (items === null) return <Loader2 className="mx-auto my-2 size-4 animate-spin text-muted-foreground" />;
  if (!items.length) return <p className="px-1 text-xs text-muted-foreground">{t('empty')}</p>;

  const who = (id: string | null) => (id ? (id === user?.id ? tl('you') : (memberName(members, id) ?? tl('teammate'))) : null);
  const shown = limit && !all ? items.slice(0, limit) : items;

  const line = (it: TimelineItem): string => {
    const m = it.meta ?? {};
    switch (it.kind) {
      case 'messages':
        return t('messages', { count: Number(m.count ?? 0), channel: t(`channel_${m.channel === 'messenger' ? 'messenger' : 'whatsapp'}`) });
      case 'call':
        return m.logged ? (it.title ? t('callOutcome', { outcome: it.title }) : t('callSkipped')) : t('callNotLogged');
      case 'note':
        return t('note');
      case 'stage':
        return m.from ? t('stageMoved', { from: String(m.from), to: it.title || '?' }) : t('stageSet', { to: it.title || '?' });
      case 'lead':
        if (it.title === 'converted') return t('leadConverted');
        if (it.title === 'repeat') return t('leadRepeat', { source: tl(`sources.${String(m.source ?? 'manual')}`) });
        return t('leadCreated', { source: tl(`sources.${String(m.source ?? 'manual')}`) });
      case 'meeting':
        return t(m.upcoming ? 'meetingUpcoming' : 'meeting', { title: it.title, status: t(`meetingStatus_${String(m.status)}`) });
      case 'deal':
        return t('deal', { title: it.title, value: `${Number(m.value ?? 0).toLocaleString()} ${m.currency ?? ''}`.trim() });
      case 'email':
        return t(m.incoming ? 'emailIn' : m.failed ? 'emailFailed' : 'emailOut', { subject: it.title || t('noSubject') });
    }
  };

  return (
    <div className={cn('space-y-0', className)}>
      <ol className="relative space-y-3 border-l border-border pl-4">
        {shown.map((it) => {
          const Icon = it.kind === 'call' && it.meta?.connected === false ? PhoneMissed : ICON[it.kind];
          const person = who(it.user_id);
          const head = line(it);
          return (
            <li key={it.id} className="relative text-xs">
              <span className="absolute -left-[1.4rem] top-0 flex size-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
                <Icon className="size-3" />
              </span>
              <p className="font-medium text-foreground">
                {head}
                {it.kind === 'note' && it.meta?.pinned ? <Pin className="ml-1 inline size-3 text-amber-600" /> : null}
                {(it.kind === 'stage' || it.kind === 'email') && it.meta?.automation ? <span className="ml-1 font-normal text-muted-foreground">({t('byAutomation')})</span> : null}
              </p>
              {it.body && (
                <p className={cn('mt-0.5 whitespace-pre-wrap text-muted-foreground', (it.kind === 'messages' || it.kind === 'email') && 'line-clamp-2')}>
                  {it.kind === 'messages' ? `${it.meta?.from_customer ? t('them') : t('us')}: ${it.body}` : it.body}
                </p>
              )}
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                <span title={format(new Date(it.at), 'PPpp', { locale: dateLocale })}>{formatDistanceToNow(new Date(it.at), { addSuffix: true, locale: dateLocale })}</span>
                {person ? ` · ${person}` : ''}
                {it.kind === 'messages' && it.link?.conversation_id && (
                  <>
                    {' · '}
                    {onOpenConversation ? (
                      <button type="button" className="text-primary hover:underline" onClick={() => onOpenConversation(it.link!.conversation_id!)}>
                        {t('openChat')}
                      </button>
                    ) : (
                      <Link href={`/inbox?c=${it.link.conversation_id}`} className="text-primary hover:underline">
                        {t('openChat')}
                      </Link>
                    )}
                  </>
                )}
                {it.kind === 'email' && (
                  <>
                    {' · '}
                    <Link href={`/email?c=${contactId}`} className="text-primary hover:underline">
                      {t('openEmail')}
                    </Link>
                  </>
                )}
                {(it.kind === 'stage' || it.kind === 'lead') && it.link?.lead_id && (
                  <>
                    {' · '}
                    <Link href={`/leads?lead=${it.link.lead_id}`} className="text-primary hover:underline">
                      {t('openLead')}
                    </Link>
                  </>
                )}
              </p>
            </li>
          );
        })}
      </ol>
      {limit && items.length > limit && (
        <button type="button" className="mt-2 text-xs text-primary hover:underline" onClick={() => setAll((v) => !v)}>
          {all ? t('showLess') : t('showAll', { count: items.length })}
        </button>
      )}
    </div>
  );
}
