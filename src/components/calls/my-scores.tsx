'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { api } from '@/components/leads/shared';
import { getDateLocale } from '@/i18n/date-locale';
import { percent, type CallReview } from '@/lib/calls/qa';

type Row = CallReview & { call: { started_at: string; number: string | null; outcome_label: string | null } | null };

/** CC7: an agent's own QA scores. */
export function MyScores() {
  const t = useTranslations('CallsPage');
  const dateLocale = getDateLocale(useLocale());
  const [data, setData] = useState<{ reviews: Row[]; average: number | null } | null>(null);

  useEffect(() => {
    api<{ reviews: Row[]; average: number | null }>('/api/qa/reviews?agent=me', { cache: 'no-store' })
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
  }, []);

  if (!data) return <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />;
  if (!data.reviews.length) return <p className="py-10 text-center text-sm text-muted-foreground">{t('noScoresYet')}</p>;
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border bg-card p-4">
        <p className="text-xs text-muted-foreground">{t('averageScore')}</p>
        <p className="text-3xl font-semibold tabular-nums">{data.average}%</p>
        <p className="text-xs text-muted-foreground">{t('reviewCount', { count: data.reviews.length })}</p>
      </div>
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {data.reviews.map((r) => (
          <li key={r.id} className="space-y-1 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-semibold tabular-nums">{percent(r)}%</span>
              <span className="text-xs text-muted-foreground">
                {r.call ? format(new Date(r.call.started_at), 'PP p', { locale: dateLocale }) : ''}
                {r.call?.outcome_label ? ` · ${r.call.outcome_label}` : ''}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
              {Object.entries(r.scores).map(([id, s]) => (
                <span key={id}>
                  {s.label}: {s.score}/{s.max}
                </span>
              ))}
            </div>
            {r.comment && <p className="whitespace-pre-wrap text-sm">{r.comment}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
