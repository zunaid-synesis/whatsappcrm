'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useFormatter, useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/components/leads/shared';
import { useDefaultCountry } from '@/hooks/use-default-country';
import { samePhone } from '@/lib/phone/normalize';
import type { ReviewSide } from '@/lib/duplicates/review';
import { cn } from '@/lib/utils';
import { announceDuplicatesChanged, reasonKey, type Pair } from './types';

type Choosable = 'name' | 'phone' | 'email' | 'company' | 'stage_id' | 'owner_id' | 'deal_id';

const LABEL_OF: Record<Choosable, keyof ReviewSide> = {
  name: 'name',
  phone: 'phone',
  email: 'email',
  company: 'company',
  stage_id: 'stage',
  owner_id: 'owner',
  deal_id: 'deal',
};

/** Fields that differ and need a choice (empty on one side = take the other, no question). */
function differing(pair: Pair): Choosable[] {
  const base: Choosable[] = ['name', 'phone', 'email', 'company'];
  const fields = pair.kind === 'lead' ? [...base, 'stage_id', 'owner_id', 'deal_id'] as Choosable[] : base;
  return fields.filter((f) => {
    const a = pair.a[f];
    const b = pair.b[f];
    // Stage and owner must be chosen even when one side is empty (unowned).
    if (f === 'stage_id' || f === 'owner_id') return (a ?? null) !== (b ?? null);
    return !!a && !!b && a !== b;
  });
}

/** Why a pair can't be merged, if it can't (the server checks this too). */
function blocker(pair: Pair, country: ReturnType<typeof useDefaultCountry>): string | null {
  if (pair.kind === 'contact') {
    const waA = pair.a.channels.includes('whatsapp');
    const waB = pair.b.channels.includes('whatsapp');
    if (waA && waB && pair.a.phone && pair.b.phone && !samePhone(pair.a.phone, pair.b.phone, country)) return 'twoWhatsapp';
    if (pair.a.messenger_id && pair.b.messenger_id) return 'twoMessenger';
  } else if (pair.a.contact_id && pair.b.contact_id && pair.a.contact_id !== pair.b.contact_id) {
    return 'leadContactsDiffer';
  }
  return null;
}

export function CompareDialog({ pair, open, onClose, onDone }: { pair: Pair | null; open: boolean; onClose: () => void; onDone?: () => void }) {
  const t = useTranslations('Duplicates');
  const fmt = useFormatter();
  const country = useDefaultCountry();
  const [keepId, setKeepId] = useState<string>('');
  const [choices, setChoices] = useState<Partial<Record<Choosable, string>>>({});
  const [ai, setAi] = useState<{ reason: string | null; keep: string | null; loading: boolean }>({ reason: null, keep: null, loading: false });
  const [step, setStep] = useState<'compare' | 'confirm'>('compare');
  const [busy, setBusy] = useState<string | null>(null);

  const diff = useMemo(() => (pair ? differing(pair) : []), [pair]);
  const block = pair ? blocker(pair, country) : null;

  // A WhatsApp chat stays tied to its number: when only one side has one, its phone is fixed.
  const lockedPhone = useMemo(() => {
    if (!pair || pair.kind !== 'contact') return null;
    const waA = pair.a.channels.includes('whatsapp');
    const waB = pair.b.channels.includes('whatsapp');
    if (waA && !waB) return pair.a.id;
    if (waB && !waA) return pair.b.id;
    return null;
  }, [pair]);

  useEffect(() => {
    if (!pair || !open) return;
    queueMicrotask(() => {
      const keep = pair.ai_keep && [pair.a.id, pair.b.id].includes(pair.ai_keep) ? pair.ai_keep : pair.a.id;
      setKeepId(keep);
      setStep('compare');
      setAi({ reason: pair.ai_reason, keep: pair.ai_keep, loading: false });
      const start: Partial<Record<Choosable, string>> = {};
      for (const f of differing(pair)) start[f] = keep;
      if (lockedPhone) start.phone = lockedPhone;
      setChoices(start);
    });
    if (pair.strength === 'possible' && !pair.ai_reason) {
      queueMicrotask(() => setAi((s) => ({ ...s, loading: true })));
      api<{ ai_reason: string | null; ai_keep: string | null }>(`/api/duplicates/${pair.id}/explain`, { method: 'POST' })
        .then((d) => setAi({ reason: d.ai_reason, keep: d.ai_keep, loading: false }))
        .catch(() => setAi((s) => ({ ...s, loading: false })));
    }
  }, [pair, open, lockedPhone]);

  if (!pair) return null;
  const keep = keepId === pair.b.id ? pair.b : pair.a;
  const remove = keep === pair.a ? pair.b : pair.a;

  const pickKeep = (id: string) => {
    setKeepId(id);
    // Untouched choices follow the kept record.
    const next: Partial<Record<Choosable, string>> = {};
    for (const f of diff) next[f] = id;
    if (lockedPhone) next.phone = lockedPhone;
    setChoices(next);
  };

  const body = () => {
    const out: Record<string, string | null> = {};
    for (const f of diff) {
      const side = choices[f] === pair.b.id ? pair.b : pair.a;
      out[f] = (side[f] as string | null) ?? null;
    }
    return out;
  };

  const act = async (action: 'not_duplicate' | 'later') => {
    setBusy(action);
    try {
      await api(`/api/duplicates/${pair.id}`, { method: 'PATCH', body: JSON.stringify({ action }) });
      toast.success(t(action === 'later' ? 'toastLater' : 'toastNotDuplicate'));
      announceDuplicatesChanged();
      onDone?.();
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const merge = async () => {
    setBusy('merge');
    try {
      const r = await api<{ lead_pairs?: number }>(`/api/duplicates/${pair.id}/merge`, {
        method: 'POST',
        body: JSON.stringify({ keep_id: keep.id, choices: body() }),
      });
      toast.success(t('toastMerged'));
      if (r.lead_pairs) toast.info(t('toastLeadPairs', { count: r.lead_pairs }));
      announceDuplicatesChanged();
      onDone?.();
      onClose();
    } catch (err) {
      const code = ((err as Error & { data?: { code?: string } }).data?.code ?? 'merge_failed') as string;
      toast.error(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.merge_failed'));
      setStep('compare');
    } finally {
      setBusy(null);
    }
  };

  const date = (iso: string | null) => (iso ? fmt.dateTime(new Date(iso), { dateStyle: 'medium' }) : '—');

  const rows: { key: string; label: string; field?: Choosable; show: (s: ReviewSide) => string }[] = [
    { key: 'name', label: t('field.name'), field: 'name', show: (s) => s.name ?? '—' },
    { key: 'phone', label: t('field.phone'), field: 'phone', show: (s) => s.phone ?? '—' },
    { key: 'email', label: t('field.email'), field: 'email', show: (s) => s.email ?? '—' },
    { key: 'company', label: t('field.company'), field: 'company', show: (s) => s.company ?? '—' },
    { key: 'source', label: t('field.source'), show: (s) => s.source ?? '—' },
    { key: 'stage', label: t('field.stage'), field: pair.kind === 'lead' ? 'stage_id' : undefined, show: (s) => s.stage ?? '—' },
    { key: 'owner', label: t('field.owner'), field: pair.kind === 'lead' ? 'owner_id' : undefined, show: (s) => s.owner ?? t('unowned') },
    ...(pair.kind === 'lead' ? [{ key: 'deal', label: t('field.deal'), field: 'deal_id' as Choosable, show: (s: ReviewSide) => s.deal ?? '—' }] : []),
    ...(pair.kind === 'contact'
      ? [
          { key: 'channels', label: t('field.channels'), show: (s: ReviewSide) => (s.channels.length ? s.channels.map((c) => t(`channel.${c}`)).join(', ') : '—') },
          { key: 'leads', label: t('field.leads'), show: (s: ReviewSide) => String(s.leads) },
        ]
      : []),
    { key: 'activity', label: t('field.lastActivity'), show: (s) => date(s.last_activity_at) },
    { key: 'created', label: t('field.created'), show: (s) => date(s.created_at) },
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {t(pair.kind === 'contact' ? 'titleContact' : 'titleLead')}
            <Badge variant={pair.strength === 'strong' ? 'default' : 'secondary'}>{t(`strength.${pair.strength}`)}</Badge>
          </DialogTitle>
          <DialogDescription>{t(reasonKey(pair), { value: String(pair.detail.value ?? pair.detail.email ?? pair.detail.phone ?? '') })}</DialogDescription>
        </DialogHeader>

        {step === 'compare' ? (
          <div className="space-y-3">
            {(ai.loading || ai.reason) && (
              <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-2 text-sm">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                {ai.loading ? <span className="text-muted-foreground">{t('aiThinking')}</span> : <span>{ai.reason}</span>}
              </div>
            )}
            {block && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                <span>{t(`block.${block}`)}</span>
              </div>
            )}
            <div className="max-h-[55vh] overflow-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-background">
                  <tr className="border-b">
                    <th className="w-32 p-2 text-left font-medium text-muted-foreground" />
                    {[pair.a, pair.b].map((s) => (
                      <th key={s.id} className="p-2 text-left">
                        <label className="flex cursor-pointer items-center gap-2 font-medium">
                          <input type="radio" name="keep" checked={keep.id === s.id} onChange={() => pickKeep(s.id)} disabled={!pair.can_decide} />
                          {t('keepThis')}
                          {ai.keep === s.id && <span className="text-xs font-normal text-primary">{t('aiSuggests')}</span>}
                        </label>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const choose = r.field && diff.includes(r.field);
                    return (
                      <tr key={r.key} className={cn('border-b last:border-0', choose && 'bg-amber-500/5')}>
                        <td className="p-2 align-top text-muted-foreground">{r.label}</td>
                        {[pair.a, pair.b].map((s) => (
                          <td key={s.id} className="p-2 align-top break-all">
                            {choose && r.field ? (
                              <label className="flex cursor-pointer items-start gap-2">
                                <input
                                  type="radio"
                                  className="mt-1"
                                  name={`f-${r.key}`}
                                  checked={choices[r.field] === s.id}
                                  disabled={!pair.can_decide || (r.field === 'phone' && !!lockedPhone)}
                                  onChange={() => setChoices((c) => ({ ...c, [r.field as Choosable]: s.id }))}
                                />
                                <span>{r.show(s)}</span>
                              </label>
                            ) : (
                              r.show(s)
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {diff.length > 0 && <p className="text-xs text-muted-foreground">{t('chooseHint')}</p>}
            {lockedPhone && diff.includes('phone') && <p className="text-xs text-muted-foreground">{t('phoneLocked')}</p>}
            {!pair.can_decide && <p className="text-xs text-muted-foreground">{t('cannotDecide')}</p>}
          </div>
        ) : (
          <div className="space-y-2 text-sm">
            <p>{t('confirmKeep', { keep: keep.name || keep.phone || keep.email || '—', remove: remove.name || remove.phone || remove.email || '—' })}</p>
            <p>{t(pair.kind === 'contact' ? 'confirmMovesContact' : 'confirmMovesLead')}</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {diff.map((f) => {
                const side = choices[f] === pair.b.id ? pair.b : pair.a;
                return (
                  <li key={f}>
                    {t(`field.${f === 'stage_id' ? 'stage' : f === 'owner_id' ? 'owner' : f === 'deal_id' ? 'deal' : f}`)}: {String(side[LABEL_OF[f]] ?? (f === 'owner_id' ? t('unowned') : '—'))}
                  </li>
                );
              })}
            </ul>
            {pair.kind === 'lead' && pair.a.deal_id && pair.b.deal_id && pair.a.deal_id !== pair.b.deal_id && <p>{t('confirmDeals')}</p>}
            <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 font-medium">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
              {t('noUndo')}
            </p>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2">
          {step === 'compare' ? (
            <>
              <Button variant="ghost" onClick={() => act('later')} disabled={!pair.can_decide || !!busy}>
                {busy === 'later' && <Loader2 className="size-4 animate-spin" />} {t('later')}
              </Button>
              <Button variant="outline" onClick={() => act('not_duplicate')} disabled={!pair.can_decide || !!busy}>
                {busy === 'not_duplicate' && <Loader2 className="size-4 animate-spin" />} {t('notDuplicate')}
              </Button>
              <Button onClick={() => setStep('confirm')} disabled={!pair.can_decide || !!block || !!busy}>
                {t('merge')}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep('compare')} disabled={!!busy}>
                {t('back')}
              </Button>
              <Button variant="destructive" onClick={merge} disabled={!!busy}>
                {busy === 'merge' && <Loader2 className="size-4 animate-spin" />} {t('confirmMerge')}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
