'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useFormatter, useTranslations } from 'next-intl';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/components/leads/shared';
import { useDefaultCountry } from '@/hooks/use-default-country';
import { samePhone } from '@/lib/phone/normalize';
import type { ReviewSide } from '@/lib/duplicates/review';
import { cn } from '@/lib/utils';
import { announceDuplicatesChanged, reasonKey, type Pair } from './types';

type Choosable = 'name' | 'phone' | 'email' | 'company' | 'stage_id' | 'owner_id' | 'deal_id';
/** Fields typed or copied into the merged result. */
const TEXT = ['name', 'phone', 'email', 'company'] as const;
type TextField = (typeof TEXT)[number] | 'secondary_phone';
type Values = Record<TextField, string>;
const digits = (s: string) => s.replace(/\D/g, '');

/** Start the result from the kept record, filling gaps from the other; the WhatsApp number stays the phone. */
function startValues(keep: ReviewSide, other: ReviewSide, lockedSide: ReviewSide | null): Values {
  const v = { secondary_phone: '' } as Values;
  for (const f of TEXT) v[f] = (keep[f] as string | null) || (other[f] as string | null) || '';
  if (lockedSide?.phone) v.phone = lockedSide.phone;
  const spare = [keep.phone, other.phone].find((x) => x && digits(x) !== digits(v.phone));
  v.secondary_phone = spare ?? '';
  return v;
}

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
  const [values, setValues] = useState<Values>({ name: '', phone: '', email: '', company: '', secondary_phone: '' });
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
      const k = keep === pair.b.id ? pair.b : pair.a;
      setValues(startValues(k, k === pair.a ? pair.b : pair.a, lockedPhone ? (lockedPhone === pair.a.id ? pair.a : pair.b) : null));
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
    const k = id === pair.b.id ? pair.b : pair.a;
    setValues(startValues(k, k === pair.a ? pair.b : pair.a, lockedPhone ? (lockedPhone === pair.a.id ? pair.a : pair.b) : null));
  };

  // Copy one record's value into the result. A phone that can't be the main one (WhatsApp) goes to Second phone.
  const copy = (f: (typeof TEXT)[number], s: ReviewSide) => {
    const v = (s[f] as string | null) ?? '';
    if (f === 'phone' && lockedPhone && s.id !== lockedPhone) setValues((x) => ({ ...x, secondary_phone: v }));
    else if (f === 'phone' && values.phone && digits(values.phone) !== digits(v)) setValues((x) => ({ ...x, phone: v, secondary_phone: x.phone }));
    else setValues((x) => ({ ...x, [f]: v }));
  };

  const body = () => {
    const out: Record<string, string | null> = {};
    for (const f of diff) {
      if ((TEXT as readonly string[]).includes(f)) continue;
      const side = choices[f] === pair.b.id ? pair.b : pair.a;
      out[f] = (side[f] as string | null) ?? null;
    }
    for (const f of [...TEXT, 'secondary_phone'] as const) out[f] = values[f].trim() || null;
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
      <DialogContent className="sm:max-w-4xl">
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
                    <th className="w-56 p-2 text-left font-medium">{t('mergedResult')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const text = (TEXT as readonly string[]).includes(r.key) ? (r.key as (typeof TEXT)[number]) : null;
                    const choose = !text && r.field && diff.includes(r.field);
                    const differs = text && diff.includes(text);
                    return (
                      <tr key={r.key} className={cn('border-b last:border-0', (choose || differs) && 'bg-amber-500/5')}>
                        <td className="p-2 align-top text-muted-foreground">{r.label}</td>
                        {[pair.a, pair.b].map((s) => (
                          <td key={s.id} className="p-2 align-top break-all">
                            {text ? (
                              <div className="flex items-start justify-between gap-1">
                                <span>{r.show(s)}</span>
                                {pair.can_decide && s[text] && (
                                  <Button type="button" variant="ghost" size="icon-sm" className="shrink-0" aria-label={t('useValue', { value: String(s[text]) })} title={t('useValue', { value: String(s[text]) })} onClick={() => copy(text, s)}>
                                    <ArrowRight className="size-3.5" />
                                  </Button>
                                )}
                              </div>
                            ) : choose && r.field ? (
                              <label className="flex cursor-pointer items-start gap-2">
                                <input
                                  type="radio"
                                  className="mt-1"
                                  name={`f-${r.key}`}
                                  checked={choices[r.field] === s.id}
                                  disabled={!pair.can_decide}
                                  onChange={() => setChoices((c) => ({ ...c, [r.field as Choosable]: s.id }))}
                                />
                                <span>{r.show(s)}</span>
                              </label>
                            ) : (
                              r.show(s)
                            )}
                          </td>
                        ))}
                        <td className="p-2 align-top">
                          {text ? (
                            <Input
                              value={values[text]}
                              aria-label={r.label}
                              maxLength={text === 'email' ? 320 : text === 'phone' ? 40 : 200}
                              disabled={!pair.can_decide}
                              readOnly={text === 'phone' && !!lockedPhone}
                              onChange={(e) => setValues((x) => ({ ...x, [text]: e.target.value }))}
                              className="h-8"
                            />
                          ) : choose && r.field ? (
                            <span className="text-muted-foreground">{r.show(choices[r.field] === pair.b.id ? pair.b : pair.a)}</span>
                          ) : null}
                          {r.key === 'phone' && (
                            <div className="mt-1 space-y-1">
                              <Input
                                value={values.secondary_phone}
                                aria-label={t('secondPhone')}
                                placeholder={t('secondPhone')}
                                maxLength={40}
                                disabled={!pair.can_decide}
                                onChange={(e) => setValues((x) => ({ ...x, secondary_phone: e.target.value }))}
                                className="h-8"
                              />
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">{t('editHint')}</p>
            {lockedPhone && <p className="text-xs text-muted-foreground">{t('phoneLockedSecond')}</p>}
            {!pair.can_decide && <p className="text-xs text-muted-foreground">{t('cannotDecide')}</p>}
          </div>
        ) : (
          <div className="space-y-2 text-sm">
            <p>{t('confirmKeep', { keep: keep.name || keep.phone || keep.email || '—', remove: remove.name || remove.phone || remove.email || '—' })}</p>
            <p>{t(pair.kind === 'contact' ? 'confirmMovesContact' : 'confirmMovesLead')}</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {([...TEXT, 'secondary_phone'] as const).filter((f) => values[f].trim()).map((f) => (
                <li key={f}>
                  {f === 'secondary_phone' ? t('secondPhone') : t(`field.${f}`)}: {values[f].trim()}
                </li>
              ))}
              {diff.filter((f) => !(TEXT as readonly string[]).includes(f)).map((f) => {
                const side = choices[f] === pair.b.id ? pair.b : pair.a;
                return (
                  <li key={f}>
                    {t(`field.${f === 'stage_id' ? 'stage' : f === 'owner_id' ? 'owner' : 'deal'}`)}: {String(side[LABEL_OF[f]] ?? (f === 'owner_id' ? t('unowned') : '—'))}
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
