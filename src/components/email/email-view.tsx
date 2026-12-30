'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import { ArrowLeft, Loader2, Mail, Send, Settings2, LayoutTemplate, Zap } from 'lucide-react';
import { usePermissions } from '@/hooks/use-permissions';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { useCan } from '@/hooks/use-can';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import { EmailThread } from './email-thread';
import { EMAIL_SENT_EVENT, emailApi, useEmailSetup } from './use-email';

interface Thread {
  contact_id: string;
  last_at: string;
  subject: string;
  snippet: string;
  direction: 'in' | 'out';
  unread: number;
  total: number;
  name: string | null;
  email: string | null;
}

/** The Email page: threads per contact on the left, the open thread on the right. */
export function EmailView() {
  const t = useTranslations('Email');
  const locale = useLocale();
  const dateLocale = getDateLocale(locale);
  const router = useRouter();
  const params = useSearchParams();
  const open = params.get('c');
  const setup = useEmailSetup();
  const canAdmin = useCan('edit-settings');
  const canBulk = usePermissions().can('email.bulk');
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(() => {
    emailApi<{ threads: Thread[]; next: number | null }>('/api/email/threads')
      .then((d) => {
        setThreads(d.threads);
        setNext(d.next);
      })
      .catch((err: Error) => {
        setThreads([]);
        toast.error(err.message);
      });
  }, []);

  useEffect(() => {
    load();
    window.addEventListener(EMAIL_SENT_EVENT, load);
    const id = setInterval(load, 60_000);
    return () => {
      window.removeEventListener(EMAIL_SENT_EVENT, load);
      clearInterval(id);
    };
  }, [load]);

  const more = async () => {
    if (next === null) return;
    setLoadingMore(true);
    try {
      const d = await emailApi<{ threads: Thread[]; next: number | null }>(`/api/email/threads?offset=${next}`);
      setThreads((list) => [...(list ?? []), ...d.threads]);
      setNext(d.next);
    } finally {
      setLoadingMore(false);
    }
  };

  const select = (id: string | null) => router.replace(id ? `/email?c=${id}` : '/email', { scroll: false });

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[420px] flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{setup?.configured ? t('subtitle', { from: setup.from_email ?? '' }) : t('subtitleOff')}</p>
        </div>
        <div className="flex gap-2">
        <Link href="/email/templates" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          <LayoutTemplate className="size-4" /> {t('templates')}
        </Link>
        {canBulk && (
          <Link href="/email/bulk" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Send className="size-4" /> {t('bulk')}
          </Link>
        )}
        {canBulk && (
          <Link href="/email/automations" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Zap className="size-4" /> {t('automations')}
          </Link>
        )}
        {canAdmin && (
          <Link href="/settings?tab=email" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Settings2 className="size-4" /> {t('settings')}
          </Link>
        )}
        </div>
      </div>

      <div className="grid min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-card md:grid-cols-[320px_minmax(0,1fr)]">
        <div className={cn('min-h-0 overflow-y-auto border-border md:border-r', open && 'hidden md:block')}>
          {threads === null ? (
            <div className="flex justify-center py-10">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : threads.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
              <Mail className="size-8 text-muted-foreground" />
              <p className="font-medium">{t('emptyTitle')}</p>
              <p className="text-sm text-muted-foreground">{setup?.configured ? t('emptyBody') : t('notSetUp')}</p>
            </div>
          ) : (
            <ul>
              {threads.map((th) => (
                <li key={th.contact_id}>
                  <button
                    type="button"
                    onClick={() => select(th.contact_id)}
                    className={cn(
                      'block w-full border-b border-border/60 px-4 py-3 text-left hover:bg-muted/50',
                      open === th.contact_id && 'bg-primary/5',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={cn('truncate text-sm', th.unread > 0 ? 'font-semibold' : 'font-medium')}>{th.name || th.email || t('unknown')}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {formatDistanceToNow(new Date(th.last_at), { addSuffix: true, locale: dateLocale })}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {th.direction === 'out' && `${t('you')}: `}
                        {th.subject || th.snippet}
                      </span>
                      {th.unread > 0 && (
                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                          {th.unread}
                        </span>
                      )}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {next !== null && (
            <div className="p-3 text-center">
              <Button variant="outline" size="sm" onClick={() => void more()} disabled={loadingMore}>
                {loadingMore && <Loader2 className="size-4 animate-spin" />} {t('loadMore')}
              </Button>
            </div>
          )}
        </div>

        <div className={cn('min-h-0', !open && 'hidden md:block')}>
          {open ? (
            <div className="flex h-full flex-col">
              <Button variant="ghost" size="sm" className="m-2 self-start md:hidden" onClick={() => select(null)}>
                <ArrowLeft className="size-4" /> {t('back')}
              </Button>
              <div className="min-h-0 flex-1">
                <EmailThread key={open} contactId={open} onChanged={load} />
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">{t('pickThread')}</div>
          )}
        </div>
      </div>
    </div>
  );
}
