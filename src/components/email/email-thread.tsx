'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { AlertTriangle, Bot, Loader2, Paperclip, Send, User } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/hooks/use-can';
import { EMAIL_READ_EVENT } from '@/hooks/use-email-unread';
import { getDateLocale } from '@/i18n/date-locale';
import { replySubject } from '@/lib/email/core';
import { cn } from '@/lib/utils';
import { EMAIL_SENT_EVENT, emailApi, useEmailSetup, type EmailRow } from './use-email';

interface ThreadContact {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
}

/** One contact's emails, with a reply box. */
export function EmailThread({ contactId, onChanged }: { contactId: string; onChanged?: () => void }) {
  const t = useTranslations('Email');
  const locale = useLocale();
  const dateLocale = getDateLocale(locale);
  const setup = useEmailSetup();
  const canSend = useCan('send-messages');
  const [data, setData] = useState<{ contact: ThreadContact; emails: EmailRow[] } | null>(null);
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(
    (markRead: boolean) =>
      emailApi<{ contact: ThreadContact; emails: EmailRow[] }>(`/api/email/threads/${contactId}`)
        .then((d) => {
          setData(d);
          const last = [...d.emails].reverse().find((e) => e.subject);
          setSubject((s) => s || replySubject(last?.subject));
          if (markRead && d.emails.some((e) => e.direction === 'in' && !e.read_at)) {
            void fetch(`/api/email/threads/${contactId}`, { method: 'PATCH' }).then(() => {
              window.dispatchEvent(new Event(EMAIL_READ_EVENT));
              onChanged?.();
            });
          }
        })
        .catch((err: Error) => toast.error(err.message)),
    [contactId, onChanged],
  );

  useEffect(() => {
    void load(true);
    const onSent = (e: Event) => {
      if ((e as CustomEvent<{ contactId?: string }>).detail?.contactId === contactId) void load(false);
    };
    window.addEventListener(EMAIL_SENT_EVENT, onSent);
    return () => window.removeEventListener(EMAIL_SENT_EVENT, onSent);
  }, [load, contactId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [data?.emails.length]);

  const send = async () => {
    if (!data) return;
    setSending(true);
    try {
      const lastIn = [...data.emails].reverse().find((e) => e.direction === 'in');
      await emailApi('/api/email/send', {
        method: 'POST',
        body: JSON.stringify({ contact_id: contactId, subject, text, reply_to_id: lastIn?.id ?? null }),
      });
      setText('');
      toast.success(t('compose.sent', { to: data.contact.email ?? '' }));
      await load(false);
      onChanged?.();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  if (!data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const { contact, emails } = data;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{contact.name || contact.email}</p>
          <p className="truncate text-xs text-muted-foreground">{[contact.email, contact.company].filter(Boolean).join(' · ')}</p>
        </div>
        <Link href={`/contacts/${contact.id}`} className="shrink-0 text-xs text-primary hover:underline">
          {t('openContact')}
        </Link>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {emails.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">{t('noEmails')}</p>}
        {emails.map((e) => (
          <div
            key={e.id}
            className={cn(
              'max-w-[85%] rounded-lg border p-3 text-sm',
              e.direction === 'out' ? 'ml-auto border-primary/20 bg-primary/5' : 'border-border bg-card',
            )}
          >
            <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {e.direction === 'out' ? (
                e.automated ? <Bot className="size-3.5" /> : <User className="size-3.5" />
              ) : null}
              <span className="font-medium text-foreground">{e.direction === 'in' ? e.from_name || e.from_email : t('you')}</span>
              <span>{format(new Date(e.created_at), 'PP p', { locale: dateLocale })}</span>
              {e.status === 'failed' && (
                <span className="flex items-center gap-1 text-destructive" title={e.error ?? undefined}>
                  <AlertTriangle className="size-3.5" /> {t('failed')}
                </span>
              )}
              {e.attachment_count > 0 && (
                <span className="flex items-center gap-1" title={t('attachmentsHint')}>
                  <Paperclip className="size-3.5" /> {e.attachment_count}
                </span>
              )}
            </div>
            {e.subject && <p className="mb-1 font-medium">{e.subject}</p>}
            <p className="whitespace-pre-wrap break-words">{e.body_text}</p>
            {e.status === 'failed' && e.error && <p className="mt-2 text-xs text-destructive">{e.error}</p>}
          </div>
        ))}
        <div ref={bottom} />
      </div>

      {setup?.configured && canSend && contact.email ? (
        <div className="space-y-2 border-t border-border p-3">
          <Input value={subject} maxLength={500} placeholder={t('compose.subject')} onChange={(e) => setSubject(e.target.value)} />
          <Textarea value={text} rows={4} maxLength={50000} placeholder={t('replyPlaceholder')} onChange={(e) => setText(e.target.value)} />
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">{t('fromHint', { from: setup.from_email ?? '' })}</p>
            <Button size="sm" onClick={() => void send()} disabled={sending || !subject.trim() || !text.trim()}>
              {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t('compose.send')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="border-t border-border p-3 text-xs text-muted-foreground">{setup?.configured ? (contact.email ? t('viewOnly') : t('noAddress')) : t('notSetUp')}</p>
      )}
    </div>
  );
}
