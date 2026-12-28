'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeftRight, Copy, Loader2, ScanSearch } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api } from '@/components/leads/shared';
import { cn } from '@/lib/utils';
import { CompareDialog } from './compare-dialog';
import { announceDuplicatesChanged, DUPLICATES_CHANGED, reasonKey, type Pair } from './types';

type Tab = 'all' | 'contact' | 'lead';
interface ListData {
  pairs: Pair[];
  open: number;
  can_scan: boolean;
}
interface ScanResult {
  checked: number;
  total: number;
  found: number;
  next: string | null;
}

const label = (s: Pair['a']) => s.name || s.phone || s.email || '—';

export function DuplicatesView() {
  const t = useTranslations('Duplicates');
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>('all');
  const [snoozed, setSnoozed] = useState(false);
  const [data, setData] = useState<ListData | null>(null);
  const [active, setActive] = useState<Pair | null>(null);
  const [scan, setScan] = useState<{ kind: 'contact' | 'lead'; checked: number; total: number } | null>(null);

  const load = useCallback(() => {
    const q = new URLSearchParams();
    if (tab !== 'all') q.set('kind', tab);
    if (snoozed) q.set('snoozed', '1');
    api<ListData>(`/api/duplicates?${q}`, { cache: 'no-store' })
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
  }, [tab, snoozed]);

  useEffect(() => {
    load();
    window.addEventListener(DUPLICATES_CHANGED, load);
    return () => window.removeEventListener(DUPLICATES_CHANGED, load);
  }, [load]);

  // /duplicates?pair=<id> opens that pair (from a "Possible duplicate" notice).
  const pairParam = params.get('pair');
  useEffect(() => {
    if (!pairParam) return;
    api<{ pair: Pair }>(`/api/duplicates/${pairParam}`)
      .then((d) => setActive(d.pair))
      .catch(() => toast.error(t('notFound')));
  }, [pairParam, t]);

  const close = () => {
    setActive(null);
    if (pairParam) router.replace('/duplicates', { scroll: false });
  };

  const runScan = async () => {
    let found = 0;
    try {
      for (const kind of ['contact', 'lead'] as const) {
        let cursor: string | null = null;
        setScan({ kind, checked: 0, total: 0 });
        do {
          const r: ScanResult = await api<ScanResult>('/api/duplicates/scan', { method: 'POST', body: JSON.stringify({ kind, cursor }) });
          found += r.found;
          cursor = r.next;
          setScan({ kind, checked: r.checked, total: r.total });
        } while (cursor);
      }
      toast.success(t('scanDone', { count: found }));
      announceDuplicatesChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setScan(null);
      load();
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <Copy className="size-5" /> {t('title')}
            {data && data.open > 0 && <Badge>{data.open}</Badge>}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {data?.can_scan && (
          <Button onClick={runScan} disabled={!!scan}>
            {scan ? <Loader2 className="size-4 animate-spin" /> : <ScanSearch className="size-4" />}
            {scan ? t('scanning', { kind: t(`kind.${scan.kind}`), checked: scan.checked, total: scan.total }) : t('scan')}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'contact', 'lead'] as Tab[]).map((k) => (
          <Button key={k} size="sm" variant={tab === k ? 'default' : 'outline'} onClick={() => setTab(k)}>
            {t(`tab.${k}`)}
          </Button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={snoozed} onChange={(e) => setSnoozed(e.target.checked)} />
          {t('showLater')}
        </label>
      </div>

      {!data ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : data.pairs.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">{t('empty')}</CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.pairs.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => setActive(p)}
                className="flex w-full flex-wrap items-center gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-muted/50"
              >
                <Badge variant={p.strength === 'strong' ? 'default' : 'secondary'}>{t(`strength.${p.strength}`)}</Badge>
                <span className="text-xs text-muted-foreground">{t(`kind.${p.kind}`)}</span>
                <span className="flex min-w-0 flex-1 items-center gap-2 font-medium">
                  <span className="truncate">{label(p.a)}</span>
                  <ArrowLeftRight className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{label(p.b)}</span>
                </span>
                <span className={cn('text-sm text-muted-foreground', 'w-full sm:w-auto')}>
                  {t(reasonKey(p), { value: String(p.detail.value ?? p.detail.email ?? p.detail.phone ?? '') })}
                </span>
                {p.snoozed_until && new Date(p.snoozed_until) > new Date() && <Badge variant="outline">{t('laterBadge')}</Badge>}
              </button>
            </li>
          ))}
        </ul>
      )}

      <CompareDialog pair={active} open={!!active} onClose={close} onDone={load} />
    </div>
  );
}
