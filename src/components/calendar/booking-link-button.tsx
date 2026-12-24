'use client';

import { useCallback, useState } from 'react';
import { CalendarPlus, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface BookableType {
  slug: string;
  name: string;
  duration_min: number;
}

/**
 * "Send booking link" in the chat composer: pick one of my meeting
 * types and a personal link (tied to this customer) goes into the
 * message box, ready to send or edit.
 */
export function BookingLinkButton({
  conversationId,
  disabled,
  onInsert,
}: {
  conversationId: string;
  disabled?: boolean;
  onInsert: (text: string) => void;
}) {
  const t = useTranslations('BookingLink');
  const [types, setTypes] = useState<BookableType[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (types !== null) return;
    try {
      const res = await fetch('/api/calendar/booking-link');
      const data = res.ok ? ((await res.json()) as { types: BookableType[] }) : { types: [] };
      setTypes(data.types ?? []);
    } catch {
      setTypes([]);
    }
  }, [types]);

  const pick = async (slug: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/calendar/booking-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversation_id: conversationId, type: slug }),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || !data.text) throw new Error(data.error || t('failed'));
      onInsert(data.text);
      toast.success(t('inserted'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DropdownMenu onOpenChange={(open) => open && void load()}>
      <DropdownMenuTrigger
        disabled={disabled || busy}
        title={disabled ? undefined : t('button')}
        aria-label={t('button')}
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md p-0 text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56 border-border bg-popover">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t('button')}
          </DropdownMenuLabel>
          {types === null ? (
            <div className="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('loading')}
            </div>
          ) : types.length === 0 ? (
            <DropdownMenuItem onClick={() => window.open('/settings?tab=booking', '_blank')}>
              {t('setUp')}
            </DropdownMenuItem>
          ) : (
            types.map((ty) => (
              <DropdownMenuItem key={ty.slug} onClick={() => void pick(ty.slug)}>
                <span className="flex-1 truncate">{ty.name}</span>
                <span className="ml-3 text-xs text-muted-foreground">{t('minutes', { n: ty.duration_min })}</span>
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
