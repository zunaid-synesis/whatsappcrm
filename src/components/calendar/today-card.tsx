'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Loader2, MessageCircle, RefreshCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface DigestMeeting {
  id: string;
  title: string;
  starts_at: string;
  contact_name: string | null;
  company: string | null;
  conversation_id: string | null;
  stage: string | null;
  summary: string | null;
}

interface Digest {
  count: number;
  overview: string | null;
  meetings: DigestMeeting[];
  ai: 'ok' | 'off' | 'failed' | 'none';
}

const OPEN_KEY = 'calendar.todayOpen';

async function fetchDigest(refresh: boolean): Promise<Digest> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const res = await fetch(`/api/calendar/digest?tz=${encodeURIComponent(tz)}${refresh ? '&refresh=1' : ''}`);
  const body = (await res.json().catch(() => ({}))) as { digest?: Digest; error?: string };
  if (!res.ok || !body.digest) throw new Error(body.error || res.statusText);
  return body.digest;
}

/** "Today" briefing above the calendar: count, AI overview, a note per meeting. */
export function TodayCard({ onOpen }: { onOpen: (meetingId: string) => void }) {
  const t = useTranslations('Calendar.todayCard');
  const [digest, setDigest] = useState<Digest | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (window.localStorage.getItem(OPEN_KEY) === '0') queueMicrotask(() => setOpen(false));
    fetchDigest(false)
      .then(setDigest)
      .catch(() => setFailed(true));
  }, []);

  const toggle = () => {
    setOpen((o) => {
      window.localStorage.setItem(OPEN_KEY, o ? '0' : '1');
      return !o;
    });
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      setDigest(await fetchDigest(true));
      setFailed(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  };

  if (failed && !digest) return null;

  const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const count = digest?.count ?? 0;

  return (
    <div className="mb-3 rounded-xl border border-border bg-card">
      <div className="flex items-center gap-2 px-3 py-2">
        <Sparkles className="size-4 shrink-0 text-primary" />
        <button type="button" onClick={toggle} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={open}>
          <span className="shrink-0 text-sm font-semibold text-foreground">
            {digest ? (count === 0 ? t('none') : t('count', { count })) : t('loading')}
          </span>
          {digest?.overview && !open && <span className="truncate text-xs text-muted-foreground">{digest.overview}</span>}
          {count > 0 && (open ? <ChevronUp className="ml-auto size-4 shrink-0 text-muted-foreground" /> : <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />)}
        </button>
        {!digest && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        {digest && count > 0 && (
          <Button variant="ghost" size="icon-sm" onClick={() => void refresh()} disabled={refreshing} aria-label={t('refresh')} title={t('refresh')}>
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
          </Button>
        )}
      </div>

      {digest && open && count > 0 && (
        <div className="max-h-56 space-y-2 overflow-y-auto border-t border-border px-3 py-2">
          {digest.overview && <p className="text-sm text-foreground">{digest.overview}</p>}
          {digest.ai === 'off' && <p className="text-xs text-muted-foreground">{t('aiOff')}</p>}
          {digest.ai === 'failed' && <p className="text-xs text-amber-600 dark:text-amber-400">{t('aiFailed')}</p>}
          <ul className="space-y-1.5">
            {digest.meetings.map((m) => (
              <li key={m.id} className="flex gap-3 text-sm">
                <span className="w-12 shrink-0 pt-0.5 text-xs tabular-nums text-muted-foreground">{time(m.starts_at)}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <button type="button" onClick={() => onOpen(m.id)} className="truncate font-medium text-foreground hover:underline">
                      {m.contact_name ? `${m.contact_name}${m.company ? ` · ${m.company}` : ''}` : m.title}
                    </button>
                    {m.stage && <span className="rounded bg-muted px-1.5 text-[10px] text-muted-foreground">{m.stage}</span>}
                    {m.conversation_id && (
                      <Link href={`/inbox?c=${m.conversation_id}`} className="text-muted-foreground hover:text-primary" aria-label={t('openChat')} title={t('openChat')}>
                        <MessageCircle className="size-3.5" />
                      </Link>
                    )}
                  </div>
                  {m.summary && <p className="text-xs text-muted-foreground">{m.summary}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
