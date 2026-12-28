'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CompareDialog } from './compare-dialog';
import { DUPLICATES_CHANGED, reasonKey, type Pair } from './types';

/**
 * "Possible duplicate" notice on a lead, a contact or a chat. Opens the
 * side-by-side view in place. Shows nothing when there is no open pair
 * (or the check fails: a notice must never get in the way).
 */
export function DuplicateNotice({ contactId, leadId, className }: { contactId?: string | null; leadId?: string | null; className?: string }) {
  const t = useTranslations('Duplicates');
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [active, setActive] = useState<Pair | null>(null);

  const load = useCallback(() => {
    if (!contactId && !leadId) return;
    const q = contactId ? `contact=${contactId}` : `lead=${leadId}`;
    fetch(`/api/duplicates?${q}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { pairs?: Pair[] } | null) => setPairs(d?.pairs ?? []))
      .catch(() => setPairs([]));
  }, [contactId, leadId]);

  useEffect(() => {
    load();
    window.addEventListener(DUPLICATES_CHANGED, load);
    return () => window.removeEventListener(DUPLICATES_CHANGED, load);
  }, [load]);

  if (!pairs.length) return null;
  const first = pairs[0];
  return (
    <>
      <div className={cn('flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs', className)}>
        <Copy className="size-3.5 shrink-0 text-amber-500" />
        <span className="min-w-0 flex-1">
          <span className="font-medium">{t('notice', { count: pairs.length })}</span>{' '}
          <span className="text-muted-foreground">{t(reasonKey(first), { value: String(first.detail.value ?? first.detail.email ?? first.detail.phone ?? '') })}</span>
        </span>
        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => setActive(first)}>
          {t('review')}
        </Button>
      </div>
      <CompareDialog pair={active} open={!!active} onClose={() => setActive(null)} onDone={load} />
    </>
  );
}
