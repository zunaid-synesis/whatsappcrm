'use client';

import { useEffect, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { api } from '@/components/leads/shared';
import { rate, type Assignment, type Mode } from '@/lib/distribution/core';
import type { FilterDefinition } from '@/lib/filters/core';
import { cn } from '@/lib/utils';

interface Agent {
  user_id: string;
  name: string;
  open_leads: number;
  follow_ups_due: number;
  won_90d: number;
  lost_90d: number;
  score: number;
}

interface Preview {
  total: number;
  by_source: Record<string, number>;
  counts: Record<string, number>;
  assignments: Assignment[];
  suggestion: { summary: string; reasons: Record<string, string>; fallback?: boolean } | null;
}

/** What to share out: a filter result, picked leads, or (pull back) the leads of chosen agents. */
export type DistributeSource = { kind: 'leads'; definition?: FilterDefinition; ids?: string[]; count: number } | { kind: 'pull' };

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const MODES: Mode[] = ['even', 'balance', 'ai', 'manual'];

/** CC9: share leads out among agents, or pull them back. The AI only suggests; nothing changes until Confirm. */
export function DistributeDialog({ open, onOpenChange, source, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; source: DistributeSource; onDone: () => void }) {
  const t = useTranslations('Distribute');
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [aiReady, setAiReady] = useState(false);
  const [from, setFrom] = useState<Set<string>>(new Set());
  const [openOnly, setOpenOnly] = useState(true);
  const [unassign, setUnassign] = useState(false);
  const [to, setTo] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>('even');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pull = source.kind === 'pull';

  useEffect(() => {
    if (!open) return;
    api<{ agents: Agent[]; aiReady: boolean }>('/api/distribution/agents', { cache: 'no-store' })
      .then((d) => {
        setAgents(d.agents);
        setAiReady(d.aiReady);
      })
      .catch((err: Error) => toast.error(err.message));
  }, [open]);

  const reset = () => {
    setPreview(null);
    setFrom(new Set());
    setTo(new Set());
    setCounts({});
    setUnassign(false);
    setMode('even');
  };
  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  const sourceBody = () => (source.kind === 'pull' ? { pull_from: [...from], open_only: openOnly } : source.ids ? { ids: source.ids, definition: source.definition } : { definition: source.definition });

  const plan = async () => {
    setBusy('plan');
    try {
      const body = {
        ...sourceBody(),
        tz: tz(),
        unassign: pull && unassign,
        mode,
        agents: [...to],
        counts: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v) || 0])),
      };
      setPreview(await api<Preview>('/api/distribution/preview', { method: 'POST', body: JSON.stringify(body) }));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const apply = async () => {
    if (!preview) return;
    setBusy('apply');
    try {
      const r = await api<{ changed: number }>('/api/distribution/apply', { method: 'POST', body: JSON.stringify({ assignments: preview.assignments, mode: pull && unassign ? 'pull_back' : mode }) });
      toast.success(t('done', { count: r.changed }));
      close(false);
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const nameOf = (id: string) => agents?.find((a) => a.user_id === id)?.name ?? t('teammate');
  const toggle = (set: Set<string>, id: string, on: boolean) => {
    const n = new Set(set);
    if (on) n.add(id);
    else n.delete(id);
    return n;
  };
  const manualSum = Object.entries(counts).filter(([k]) => to.has(k)).reduce((s, [, v]) => s + (Number(v) || 0), 0);
  const ready = (pull ? from.size > 0 : true) && (pull && unassign ? true : to.size > 0) && !(mode === 'ai' && !aiReady && !(pull && unassign));

  const agentRow = (a: Agent, checked: boolean, onCheck: (v: boolean) => void, extra?: React.ReactNode) => {
    const r = rate(a.won_90d, a.won_90d + a.lost_90d);
    return (
      <label key={a.user_id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
        <input type="checkbox" className="accent-primary" checked={checked} onChange={(e) => onCheck(e.target.checked)} />
        <span className="flex-1 truncate">{a.name}</span>
        <span className="text-xs tabular-nums text-muted-foreground">{t('agentStats', { open: a.open_leads, due: a.follow_ups_due, rate: r === null ? '—' : `${r}%` })}</span>
        {extra}
      </label>
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{pull ? t('pullTitle') : t('title')}</DialogTitle>
          <DialogDescription>{pull ? t('pullDesc') : t('desc', { count: source.kind === 'leads' ? source.count : 0 })}</DialogDescription>
        </DialogHeader>

        {!agents ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : preview ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">{pull && unassign ? t('previewUnassign', { count: preview.total }) : t('previewTitle', { count: preview.total })}</p>
            {preview.suggestion?.fallback && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">{t('aiFallback')}</p>}
            {preview.suggestion?.summary && (
              <p className="flex gap-2 rounded-md bg-muted p-2 text-sm">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" /> {preview.suggestion.summary}
              </p>
            )}
            {!(pull && unassign) && (
              <ul className="divide-y divide-border rounded-md border border-border">
                {Object.entries(preview.counts)
                  .sort((a, b) => b[1] - a[1])
                  .map(([id, n]) => (
                    <li key={id} className="space-y-0.5 px-3 py-2">
                      <div className="flex justify-between gap-2 text-sm">
                        <span>{nameOf(id)}</span>
                        <span className="font-semibold tabular-nums">{t('leadCount', { count: n })}</span>
                      </div>
                      {preview.suggestion?.reasons[id] && <p className="text-xs text-muted-foreground">{preview.suggestion.reasons[id]}</p>}
                    </li>
                  ))}
              </ul>
            )}
            {preview.assignments.length < preview.total && <p className="text-xs text-muted-foreground">{t('leftOver', { count: preview.total - preview.assignments.length })}</p>}
            <p className="text-xs text-muted-foreground">{t('confirmHint')}</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pull && (
              <section className="space-y-1">
                <p className="text-sm font-medium">{t('takeFrom')}</p>
                <div className="max-h-48 overflow-y-auto">{agents.map((a) => agentRow(a, from.has(a.user_id), (v) => setFrom(toggle(from, a.user_id, v))))}</div>
                <label className="flex items-center gap-2 px-2 text-sm">
                  <input type="checkbox" className="accent-primary" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> {t('openOnly')}
                </label>
                <div className="flex gap-2 pt-2">
                  {[false, true].map((u) => (
                    <button key={String(u)} type="button" onClick={() => setUnassign(u)} className={cn('flex-1 rounded-md border px-3 py-2 text-sm', unassign === u ? 'border-primary bg-primary/10 font-medium' : 'border-border hover:bg-muted')}>
                      {u ? t('thenUnassign') : t('thenShare')}
                    </button>
                  ))}
                </div>
              </section>
            )}
            {!(pull && unassign) && (
              <>
                <section className="space-y-1">
                  <p className="text-sm font-medium">{t('shareWith')}</p>
                  <div className="max-h-56 overflow-y-auto">
                    {agents
                      .filter((a) => !from.has(a.user_id))
                      .map((a) =>
                        agentRow(
                          a,
                          to.has(a.user_id),
                          (v) => setTo(toggle(to, a.user_id, v)),
                          mode === 'manual' && to.has(a.user_id) ? (
                            <Input type="number" min={0} className="h-7 w-20" aria-label={t('howMany', { name: a.name })} value={counts[a.user_id] ?? ''} onClick={(e) => e.preventDefault()} onChange={(e) => setCounts({ ...counts, [a.user_id]: e.target.value })} />
                          ) : undefined,
                        ),
                      )}
                  </div>
                  <button type="button" className="px-2 text-xs text-primary hover:underline" onClick={() => setTo(new Set(agents.filter((a) => !from.has(a.user_id)).map((a) => a.user_id)))}>
                    {t('pickEveryone')}
                  </button>
                </section>
                <section className="space-y-1">
                  <p className="text-sm font-medium">{t('how')}</p>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {MODES.map((m) => (
                      <button key={m} type="button" disabled={m === 'ai' && !aiReady} onClick={() => setMode(m)} className={cn('rounded-md border p-2 text-left disabled:opacity-50', mode === m ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted')}>
                        <span className="flex items-center gap-1 text-sm font-medium">
                          {m === 'ai' && <Sparkles className="size-3.5" />} {t(`mode.${m}`)}
                        </span>
                        <span className="block text-xs text-muted-foreground">{m === 'ai' && !aiReady ? t('aiNotSetUp') : t(`modeHint.${m}`)}</span>
                      </button>
                    ))}
                  </div>
                  {mode === 'manual' && <p className="text-xs text-muted-foreground">{t('manualSum', { sum: manualSum, total: source.kind === 'leads' ? source.count : 0 })}</p>}
                </section>
              </>
            )}
          </div>
        )}

        <DialogFooter>
          {preview ? (
            <>
              <Button variant="outline" onClick={() => setPreview(null)}>
                {t('back')}
              </Button>
              <Button disabled={busy === 'apply' || !preview.assignments.length} onClick={() => void apply()}>
                {busy === 'apply' && <Loader2 className="size-4 animate-spin" />} {t('confirm')}
              </Button>
            </>
          ) : (
            <Button disabled={!ready || busy === 'plan'} onClick={() => void plan()}>
              {busy === 'plan' ? <Loader2 className="size-4 animate-spin" /> : mode === 'ai' && !(pull && unassign) ? <Sparkles className="size-4" /> : null} {mode === 'ai' && !(pull && unassign) ? t('suggest') : t('preview')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
