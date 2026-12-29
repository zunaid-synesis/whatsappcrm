'use client';

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { refreshOutcomes } from '@/components/calling/after-call-card';
import { api } from '@/components/leads/shared';
import { MAX_OUTCOMES, type CallOutcome } from '@/lib/calls/core';

type Row = Omit<CallOutcome, 'key'> & { key: string | null; uid: number };

let uid = 0;

/** Settings → Calling: the after-call card's outcome buttons (admins). */
export function CallOutcomesSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('Calls');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    api<{ outcomes: CallOutcome[] }>('/api/calls/outcomes')
      .then((d) => setRows(d.outcomes.map((o) => ({ ...o, uid: ++uid }))))
      .catch(() => setRows([]));
  }, []);

  const change = (fn: (r: Row[]) => Row[]) => {
    setRows((r) => (r ? fn(r) : r));
    setDirty(true);
  };
  const move = (i: number, d: -1 | 1) =>
    change((r) => {
      const n = [...r];
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });

  const save = async () => {
    if (!rows) return;
    setSaving(true);
    try {
      const d = await api<{ outcomes: CallOutcome[] }>('/api/calls/outcomes', {
        method: 'PUT',
        body: JSON.stringify({ outcomes: rows.map(({ key, label, connected, positive, unreachable }) => ({ key, label, connected, positive, unreachable: unreachable && !connected })) }),
      });
      setRows(d.outcomes.map((o) => ({ ...o, uid: ++uid })));
      setDirty(false);
      refreshOutcomes();
      toast.success(t('outcomesSaved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('outcomesTitle')}</CardTitle>
        <CardDescription>{t('outcomesDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows === null ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="hidden grid-cols-[1fr_auto_auto_auto_auto] gap-3 px-1 text-xs text-muted-foreground sm:grid">
              <span>{t('outcomeName')}</span>
              <span>{t('outcomeConnected')}</span>
              <span>{t('outcomePositive')}</span>
              <span>{t('outcomeUnreachable')}</span>
              <span className="w-24" />
            </div>
            {rows.map((r, i) => (
              <div key={r.uid} className="grid grid-cols-[1fr_auto_auto_auto_auto] items-center gap-3">
                <Input
                  value={r.label}
                  maxLength={60}
                  disabled={!canEdit}
                  onChange={(e) => change((x) => x.map((y) => (y.uid === r.uid ? { ...y, label: e.target.value } : y)))}
                  aria-label={t('outcomeName')}
                />
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={r.connected}
                  disabled={!canEdit}
                  onChange={(e) => change((x) => x.map((y) => (y.uid === r.uid ? { ...y, connected: e.target.checked } : y)))}
                  aria-label={t('outcomeConnected')}
                />
                <input
                  type="checkbox"
                  className="size-4 accent-emerald-600"
                  checked={r.positive}
                  disabled={!canEdit}
                  onChange={(e) => change((x) => x.map((y) => (y.uid === r.uid ? { ...y, positive: e.target.checked } : y)))}
                  aria-label={t('outcomePositive')}
                />
                <input
                  type="checkbox"
                  className="size-4 accent-amber-600"
                  checked={r.unreachable && !r.connected}
                  disabled={!canEdit || r.connected}
                  title={r.connected ? t('unreachableHint') : undefined}
                  onChange={(e) => change((x) => x.map((y) => (y.uid === r.uid ? { ...y, unreachable: e.target.checked } : y)))}
                  aria-label={t('outcomeUnreachable')}
                />
                <div className="flex w-24 justify-end">
                  {canEdit && (
                    <>
                      <Button variant="ghost" size="icon-sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('moveUp')}>
                        <ArrowUp className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon-sm" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={t('moveDown')}>
                        <ArrowDown className="size-4" />
                      </Button>
                      <Button variant="ghost" size="icon-sm" disabled={rows.length <= 1} onClick={() => change((x) => x.filter((y) => y.uid !== r.uid))} aria-label={t('removeOutcome')}>
                        <Trash2 className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">{t('outcomesHint')}</p>
            {canEdit && (
              <div className="flex justify-between">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={rows.length >= MAX_OUTCOMES}
                  onClick={() => change((x) => [...x, { key: null, label: '', connected: true, positive: false, unreachable: false, uid: ++uid }])}
                >
                  <Plus className="size-4" /> {t('addOutcome')}
                </Button>
                <Button size="sm" disabled={!dirty || saving} onClick={() => void save()}>
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  {t('saveOutcomes')}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
