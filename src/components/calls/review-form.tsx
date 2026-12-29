'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/components/leads/shared';
import { useCan } from '@/hooks/use-can';
import { percent, type CallReview, type QaCriterion } from '@/lib/calls/qa';
import { cn } from '@/lib/utils';

/** CC7: score a call against the scorecard, or read its review. */
export function ReviewForm({ callId, onSaved }: { callId: string; onSaved?: (r: CallReview | null) => void }) {
  const t = useTranslations('CallsPage');
  const isAdmin = useCan('edit-settings');
  const [criteria, setCriteria] = useState<QaCriterion[] | null>(null);
  const [review, setReview] = useState<CallReview | null>(null);
  const [canReview, setCanReview] = useState(false);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<{ criteria: QaCriterion[] }>('/api/qa/criteria', { cache: 'no-store' }), api<{ review: CallReview | null; canReview: boolean }>(`/api/calls/${callId}/review`, { cache: 'no-store' })])
      .then(([c, r]) => {
        setCriteria(c.criteria.filter((x) => x.enabled));
        setReview(r.review);
        setCanReview(r.canReview);
        setScores(Object.fromEntries(Object.entries(r.review?.scores ?? {}).map(([k, v]) => [k, v.score])));
        setComment(r.review?.comment ?? '');
      })
      .catch((err: Error) => toast.error(err.message));
  }, [callId]);

  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ review: CallReview }>(`/api/calls/${callId}/review`, { method: 'PUT', body: JSON.stringify({ scores, comment }) });
      setReview(r.review);
      onSaved?.(r.review);
      toast.success(t('reviewSaved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!criteria) return <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />;

  // Read-only: the agent's view, or a reviewer looking at past criteria.
  if (!canReview) {
    if (!review) return <p className="text-sm text-muted-foreground">{t('notReviewed')}</p>;
    return (
      <div className="space-y-2">
        <p className="text-sm font-semibold">{t('score', { pct: percent(review), total: review.total, max: review.max_total })}</p>
        <ul className="space-y-1 text-sm">
          {Object.entries(review.scores).map(([id, s]) => (
            <li key={id} className="flex justify-between gap-3">
              <span>{s.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {s.score}/{s.max}
              </span>
            </li>
          ))}
        </ul>
        {review.comment && <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-sm">{review.comment}</p>}
      </div>
    );
  }

  if (!criteria.length)
    return (
      <p className="text-sm text-muted-foreground">
        {t('noScorecard')}{' '}
        {isAdmin && (
          <Link href="/settings?tab=calling" className="text-primary hover:underline">
            {t('setUpScorecard')}
          </Link>
        )}
      </p>
    );

  const done = criteria.every((c) => scores[c.id] !== undefined);
  const total = criteria.reduce((a, c) => a + (scores[c.id] ?? 0), 0);
  const max = criteria.reduce((a, c) => a + c.max_points, 0);

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {criteria.map((c) => (
        <fieldset key={c.id} className="space-y-1">
          <legend className="text-sm font-medium">{c.label}</legend>
          {c.description && <p className="text-xs text-muted-foreground">{c.description}</p>}
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label={c.label}>
            {Array.from({ length: c.max_points + 1 }, (_, n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={scores[c.id] === n}
                onClick={() => setScores((s) => ({ ...s, [c.id]: n }))}
                className={cn('size-8 rounded-md border text-sm tabular-nums', scores[c.id] === n ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-muted')}
              >
                {n}
              </button>
            ))}
          </div>
        </fieldset>
      ))}
      <Textarea rows={3} maxLength={4000} value={comment} placeholder={t('commentPlaceholder')} onChange={(e) => setComment(e.target.value)} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{t('score', { pct: max ? Math.round((total / max) * 100) : 0, total, max })}</span>
        <Button type="submit" disabled={busy || !done}>
          {busy && <Loader2 className="size-4 animate-spin" />} {review ? t('updateReview') : t('saveReview')}
        </Button>
      </div>
    </form>
  );
}
