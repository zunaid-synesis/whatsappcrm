'use client';

import { useState } from 'react';
import { Copy, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { api } from '@/components/leads/shared';

const cache = new Map<string, { text: string; at: number }>();
const FRESH_MS = 10 * 60_000;

/** "What we know": an AI summary of the customer before a call or reply. */
export function CustomerBriefing({ contactId, className, compact }: { contactId: string; className?: string; compact?: boolean }) {
  const t = useTranslations('Customer.briefing');
  const cached = cache.get(contactId);
  const [text, setText] = useState<string | null>(cached && Date.now() - cached.at < FRESH_MS ? cached.text : null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(Boolean(text));

  const run = async () => {
    setLoading(true);
    setOpen(true);
    try {
      const d = await api<{ briefing: string }>(`/api/customers/${contactId}/briefing`, { method: 'POST' });
      cache.set(contactId, { text: d.briefing, at: Date.now() });
      setText(d.briefing);
    } catch (e) {
      const err = e as Error & { data?: { code?: string } };
      toast.error(err.message);
      if (!text) setOpen(false);
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <Button variant="outline" size="sm" className={cn('w-full justify-start gap-2', className)} onClick={() => void run()}>
        <Sparkles className="size-4 text-primary" /> {compact ? t('buttonShort') : t('button')}
      </Button>
    );
  }

  return (
    <div className={cn('rounded-lg border border-primary/30 bg-primary/5 p-3', className)}>
      <div className="mb-1.5 flex items-center gap-1">
        <Sparkles className="size-3.5 text-primary" />
        <p className="flex-1 text-xs font-semibold">{t('title')}</p>
        {text && (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('copy')}
              title={t('copy')}
              onClick={() => {
                void navigator.clipboard.writeText(text);
                toast.success(t('copied'));
              }}
            >
              <Copy className="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={t('refresh')} title={t('refresh')} disabled={loading} onClick={() => void run()}>
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
            </Button>
          </>
        )}
        <Button variant="ghost" size="icon-sm" aria-label={t('close')} title={t('close')} onClick={() => setOpen(false)}>
          <X className="size-3.5" />
        </Button>
      </div>
      {loading && !text ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> {t('loading')}
        </p>
      ) : (
        <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">{text}</p>
      )}
      <p className="mt-1.5 text-[10px] text-muted-foreground">{t('disclaimer')}</p>
    </div>
  );
}
