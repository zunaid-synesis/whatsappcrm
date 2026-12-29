'use client';

import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { SELECT, api } from '@/components/leads/shared';
import { TILES, type Tile } from '@/lib/calls/activity';
import type { QaCriterion } from '@/lib/calls/qa';

/** Settings → Calling: which tiles the Calls menu shows (CC6). */
export function CallTilesSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('CallsPage');
  const [tiles, setTiles] = useState<Tile[] | null>(null);
  const [saved, setSaved] = useState<Tile[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ tiles: Tile[] }>('/api/calls/tiles', { cache: 'no-store' })
      .then((d) => {
        setTiles(d.tiles);
        setSaved(d.tiles);
      })
      .catch((err: Error) => toast.error(err.message));
  }, []);

  const save = async () => {
    if (!tiles) return;
    setBusy(true);
    try {
      const d = await api<{ tiles: Tile[] }>('/api/calls/tiles', { method: 'PUT', body: JSON.stringify({ tiles }) });
      setSaved(d.tiles);
      toast.success(t('tilesSaved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (k: Tile, on: boolean) => setTiles((x) => (x ? (on ? [...x, k] : x.filter((y) => y !== k)) : x));
  const move = (k: Tile, d: number) =>
    setTiles((x) => {
      if (!x) return x;
      const i = x.indexOf(k);
      const j = i + d;
      if (i < 0 || j < 0 || j >= x.length) return x;
      const n = [...x];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('tilesTitle')}</CardTitle>
        <CardDescription>{t('tilesDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!tiles ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <ul className="space-y-1">
              {[...tiles, ...TILES.filter((k) => !tiles.includes(k))].map((k) => {
                const on = tiles.includes(k);
                return (
                  <li key={k} className="flex items-center gap-2">
                    <Switch aria-label={t(`tile.${k}`)} checked={on} disabled={!canEdit || (on && tiles.length === 1)} onCheckedChange={(v) => toggle(k, v)} />
                    <span className={on ? 'flex-1 text-sm' : 'flex-1 text-sm text-muted-foreground'}>
                      {t(`tile.${k}`)} <span className="text-xs text-muted-foreground">— {t(`tileHint.${k}`)}</span>
                    </span>
                    {on && canEdit && (
                      <>
                        <Button variant="ghost" size="icon-sm" aria-label={t('moveUp')} disabled={tiles.indexOf(k) === 0} onClick={() => move(k, -1)}>
                          <ArrowUp className="size-4" />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label={t('moveDown')} disabled={tiles.indexOf(k) === tiles.length - 1} onClick={() => move(k, 1)}>
                          <ArrowDown className="size-4" />
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-muted-foreground">{t('tilesOutcomeHint')}</p>
            {canEdit && (
              <Button size="sm" disabled={busy || JSON.stringify(tiles) === JSON.stringify(saved)} onClick={() => void save()}>
                {busy && <Loader2 className="size-4 animate-spin" />} {t('save')}
              </Button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Settings → Calling: the QA scorecard (CC7). */
export function QaScorecardSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('CallsPage');
  const [criteria, setCriteria] = useState<QaCriterion[] | null>(null);
  const [label, setLabel] = useState('');
  const [points, setPoints] = useState(5);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ criteria: QaCriterion[] }>('/api/qa/criteria', { cache: 'no-store' })
      .then((d) => setCriteria(d.criteria))
      .catch((err: Error) => toast.error(err.message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const patch = (id: string, body: Partial<QaCriterion>) => run(() => api(`/api/qa/criteria/${id}`, { method: 'PATCH', body: JSON.stringify(body) }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('scorecardTitle')}</CardTitle>
        <CardDescription>{t('scorecardDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!criteria ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : criteria.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noCriteria')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {criteria.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                <Input
                  className="h-8 min-w-40 flex-1"
                  defaultValue={c.label}
                  maxLength={120}
                  disabled={!canEdit || busy}
                  aria-label={t('criterionName')}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== c.label) void patch(c.id, { label: v });
                  }}
                />
                <select aria-label={t('points')} className={SELECT} value={c.max_points} disabled={!canEdit || busy} onChange={(e) => void patch(c.id, { max_points: Number(e.target.value) })}>
                  {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {t('upTo', { n })}
                    </option>
                  ))}
                </select>
                <Switch aria-label={t('inUse')} checked={c.enabled} disabled={!canEdit || busy} onCheckedChange={(v) => void patch(c.id, { enabled: v })} />
                {canEdit && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={t('deleteCriterion')}
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(t('confirmDeleteCriterion', { name: c.label }))) void run(() => api(`/api/qa/criteria/${c.id}`, { method: 'DELETE' }));
                    }}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const l = label.trim();
              if (!l) return;
              void run(async () => {
                await api('/api/qa/criteria', { method: 'POST', body: JSON.stringify({ label: l, max_points: points }) });
                setLabel('');
              });
            }}
          >
            <Input className="h-9 min-w-48 flex-1" value={label} maxLength={120} placeholder={t('criterionPlaceholder')} onChange={(e) => setLabel(e.target.value)} />
            <select aria-label={t('points')} className={SELECT} value={points} onChange={(e) => setPoints(Number(e.target.value))}>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {t('upTo', { n })}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" disabled={busy || !label.trim()}>
              <Plus className="size-4" /> {t('addCriterion')}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
