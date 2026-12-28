'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { reasonsForStage, type StageReason } from '@/lib/leads/reasons';

/** What goes into the PATCH body with stage_id. */
export type ReasonPayload = { reason_id?: string; reason_note?: string };

let cache: Promise<{ reasons: StageReason[]; required: boolean }> | null = null;
export function loadStageReasons(fresh = false) {
  if (!cache || fresh) {
    cache = fetch('/api/leads/reasons', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { reasons: [], required: false }))
      .catch(() => ({ reasons: [], required: false }));
  }
  return cache;
}
export function resetStageReasons() {
  cache = null;
}

type Pending = { stageName: string; reasons: StageReason[]; required: boolean; resolve: (p: ReasonPayload | null) => void };

/**
 * CC3: ask why a lead is moving before saving the move.
 * `ask(stageId, stageName)` resolves to the reason fields to send, `{}` when the
 * stage has no reasons, or null when the person cancels the move.
 */
export function useStageReasonPrompt(): { ask: (stageId: string, stageName: string) => Promise<ReasonPayload | null>; dialog: ReactNode } {
  const t = useTranslations('Leads.reasons');
  const [pending, setPending] = useState<Pending | null>(null);
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState('');
  const pendingRef = useRef<Pending | null>(null);

  useEffect(() => {
    void loadStageReasons();
  }, []);

  const ask = useCallback(async (stageId: string, stageName: string) => {
    const { reasons, required } = await loadStageReasons();
    const offered = reasonsForStage(reasons, stageId);
    if (!offered.length) return {};
    return new Promise<ReasonPayload | null>((resolve) => {
      const p = { stageName, reasons: offered, required, resolve };
      pendingRef.current = p;
      setPicked('');
      setNote('');
      setPending(p);
    });
  }, []);

  const finish = (result: ReasonPayload | null) => {
    pendingRef.current?.resolve(result);
    pendingRef.current = null;
    setPending(null);
  };

  const dialog = (
    <Dialog open={pending !== null} onOpenChange={(open) => !open && finish(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title', { stage: pending?.stageName ?? '' })}</DialogTitle>
          <DialogDescription>{pending?.required ? t('required') : t('optional')}</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label={t('reason')} className="max-h-72 space-y-1 overflow-y-auto">
          {pending?.reasons.map((r) => (
            <label key={r.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
              <input type="radio" name="stage-reason" className="size-4" checked={picked === r.id} onChange={() => setPicked(r.id)} />
              {r.label}
            </label>
          ))}
        </div>
        <Textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} placeholder={t('notePlaceholder')} rows={2} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => finish(null)}>
            {t('cancel')}
          </Button>
          {!pending?.required && (
            <Button variant="outline" onClick={() => finish(note.trim() ? { reason_note: note.trim() } : {})}>
              {t('skip')}
            </Button>
          )}
          <Button disabled={!picked} onClick={() => finish({ reason_id: picked, ...(note.trim() ? { reason_note: note.trim() } : {}) })}>
            {t('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { ask, dialog };
}
