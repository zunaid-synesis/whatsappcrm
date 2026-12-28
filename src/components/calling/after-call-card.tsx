'use client';

import { useCallback, useEffect, useState } from 'react';
import { useStageReasonPrompt } from '@/components/leads/stage-reason';
import { ChevronDown, ChevronUp, Loader2, PhoneOff, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { hasMinRole } from '@/lib/auth/roles';
import { followUpPreset, type CallOutcome } from '@/lib/calls/core';
import { CALL_LOGGED_EVENT, PENDING_CALL_EVENT, clearPendingCall, getPendingCall, type PendingCall } from '@/lib/calls/pending';
import { cn } from '@/lib/utils';
import { SELECT, api, fetchStages, toLocalInput, type StageWithCount } from '@/components/leads/shared';

type Preset = '1h' | 'tomorrow' | '3d' | 'week';
const PRESETS: Preset[] = ['1h', 'tomorrow', '3d', 'week'];
/** Outcomes that usually mean "try again tomorrow". */
const RETRY = new Set(['no_answer', 'busy', 'call_back']);

let outcomesCache: Promise<CallOutcome[]> | null = null;
const loadOutcomes = () =>
  (outcomesCache ??= api<{ outcomes: CallOutcome[] }>('/api/calls/outcomes')
    .then((d) => d.outcomes)
    .catch((err) => {
      outcomesCache = null;
      throw err;
    }));

/** Settings → Calling saved new outcomes. */
export function refreshOutcomes(): void {
  outcomesCache = null;
}

/**
 * After a Call click: a card in the corner asking how it went. Outcome,
 * note, follow-up and the lead's stage in one step. It stays (also after
 * a reload) until saved or skipped, and doesn't block the page.
 */
export function AfterCallCard() {
  const { accountRole } = useAuth();
  const isAgent = !!accountRole && hasMinRole(accountRole, 'agent');
  const [call, setCall] = useState<PendingCall | null>(null);

  useEffect(() => {
    if (!isAgent) return;
    const local = getPendingCall();
    if (local) {
      queueMicrotask(() => setCall(local));
    } else {
      // A call made on another device or before a reload.
      api<{ call: { id: string; lead_id: string | null; contact_name: string | null; started_at: string } | null }>('/api/calls?pending=1')
        .then((d) => {
          if (d.call) setCall({ id: d.call.id, leadId: d.call.lead_id, contactName: d.call.contact_name, startedAt: Date.parse(d.call.started_at) });
        })
        .catch(() => undefined);
    }
    const onPending = (e: Event) => setCall((e as CustomEvent<PendingCall | null>).detail);
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'wacrm:pending-call') setCall(getPendingCall());
    };
    window.addEventListener(PENDING_CALL_EVENT, onPending);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PENDING_CALL_EVENT, onPending);
      window.removeEventListener('storage', onStorage);
    };
  }, [isAgent]);

  if (!call) return null;
  return <Card key={call.id} call={call} onDone={() => setCall(null)} />;
}

function Card({ call, onDone }: { call: PendingCall; onDone: () => void }) {
  const t = useTranslations('Calls');
  const [outcomes, setOutcomes] = useState<CallOutcome[] | null>(null);
  const [stages, setStages] = useState<StageWithCount[]>([]);
  const [lead, setLead] = useState<{ stage_id: string; follow_up_at: string | null } | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [note, setNote] = useState('');
  // undefined = leave the lead's follow-up as it is.
  const [followUp, setFollowUp] = useState<string | null | undefined>(undefined);
  const [followTouched, setFollowTouched] = useState(false);
  const [stageId, setStageId] = useState('');
  const [saving, setSaving] = useState(false);
  const [small, setSmall] = useState(false);
  const { ask: askReason, dialog: reasonDialog } = useStageReasonPrompt();

  useEffect(() => {
    loadOutcomes()
      .then(setOutcomes)
      .catch(() => setOutcomes([]));
    if (call.leadId) {
      fetchStages().then(setStages).catch(() => undefined);
      api<{ lead: { stage_id: string; follow_up_at: string | null } }>(`/api/leads/${call.leadId}`)
        .then((d) => {
          setLead(d.lead);
          setStageId(d.lead.stage_id);
        })
        .catch(() => undefined);
    }
  }, [call.leadId]);

  const pickOutcome = (key: string) => {
    setOutcome(key);
    // Suggest tomorrow for "no answer"-type outcomes, unless chosen already.
    if (!followTouched && call.leadId) setFollowUp(RETRY.has(key) ? followUpPreset('tomorrow', new Date()).toISOString() : undefined);
  };

  const setFollow = (v: string | null | undefined) => {
    setFollowTouched(true);
    setFollowUp(v);
  };

  const save = useCallback(
    async (skip: boolean) => {
      setSaving(true);
      try {
        const body: Record<string, unknown> = { outcome: skip ? null : outcome, note: skip ? null : note };
        if (!skip && call.leadId) {
          if (followUp !== undefined) body.follow_up_at = followUp;
          if (stageId && lead && stageId !== lead.stage_id) {
            // CC3: why the lead is moving; cancelling keeps the card open.
            const why = await askReason(stageId, stages.find((s) => s.id === stageId)?.name ?? '');
            if (!why) {
              setSaving(false);
              return;
            }
            Object.assign(body, { stage_id: stageId }, why);
          }
        }
        await api(`/api/calls/${call.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        if (!skip) toast.success(t('logged'));
        clearPendingCall();
        window.dispatchEvent(new CustomEvent(CALL_LOGGED_EVENT, { detail: { leadId: call.leadId, callId: call.id, skipped: skip } }));
        onDone();
      } catch (err) {
        const status = (err as { status?: number }).status;
        // Already gone (deleted / not mine): drop the card.
        if (status === 404 || status === 403) {
          clearPendingCall();
          onDone();
        } else toast.error((err as Error).message);
      } finally {
        setSaving(false);
      }
    },
    [askReason, call, followUp, lead, note, onDone, outcome, stageId, stages, t],
  );

  const who = call.contactName || t('theCustomer');

  return (
    <div
      role="dialog"
      aria-label={t('cardTitle', { name: who })}
      className="fixed bottom-4 right-4 z-50 w-[calc(100vw-2rem)] max-w-sm rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
    >
      {reasonDialog}
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{t('cardTitle', { name: who })}</p>
        <Button variant="ghost" size="icon-sm" onClick={() => setSmall((v) => !v)} aria-label={small ? t('expand') : t('minimise')}>
          {small ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </Button>
        <Button variant="ghost" size="icon-sm" disabled={saving} onClick={() => void save(true)} aria-label={t('skip')} title={t('skip')}>
          <X className="size-4" />
        </Button>
      </div>

      {!small && (
        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4">
          {outcomes === null ? (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          ) : (
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('outcome')}>
              {outcomes.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  role="radio"
                  aria-checked={outcome === o.key}
                  onClick={() => pickOutcome(o.key)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                    outcome === o.key
                      ? o.positive
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-primary bg-primary text-primary-foreground'
                      : 'border-border hover:bg-muted',
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}

          <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('notePlaceholder')} rows={3} maxLength={5000} aria-label={t('note')} />

          {call.leadId && (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">{t('followUp')}</p>
                <div className="flex flex-wrap gap-1.5">
                  {PRESETS.map((p) => {
                    const iso = followUpPreset(p, new Date()).toISOString();
                    const active = followUp != null && Math.abs(Date.parse(followUp) - Date.parse(iso)) < 60_000;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setFollow(iso)}
                        className={cn('rounded-md border px-2 py-1 text-xs', active ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted')}
                      >
                        {t(`preset_${p}`)}
                      </button>
                    );
                  })}
                  {(followUp || (followUp === undefined && lead?.follow_up_at)) && (
                    <button type="button" onClick={() => setFollow(null)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">
                      {t('noFollowUp')}
                    </button>
                  )}
                </div>
                <input
                  type="datetime-local"
                  className={`${SELECT} w-full`}
                  value={toLocalInput(followUp === undefined ? (lead?.follow_up_at ?? null) : followUp)}
                  onChange={(e) => setFollow(e.target.value ? new Date(e.target.value).toISOString() : null)}
                  aria-label={t('followUp')}
                />
              </div>
              {stages.length > 0 && lead && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">{t('leadStage')}</span>
                  <select className={`${SELECT} w-full`} value={stageId} onChange={(e) => setStageId(e.target.value)}>
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => void save(true)}>
              <PhoneOff className="size-4" /> {t('skip')}
            </Button>
            <Button size="sm" disabled={saving || !outcome} onClick={() => void save(false)}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {t('save')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
