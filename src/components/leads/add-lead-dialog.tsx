'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SELECT, api, type Lead, type StageWithCount } from './shared';

const EMPTY = { name: '', phone: '', email: '', company: '', value: '', note: '', stage_id: '', mine: true };

/** Add a lead by hand. Offers to open the existing lead when the person is already one. */
export function AddLeadDialog({ open, stages, onClose, onAdded }: { open: boolean; stages: StageWithCount[]; onClose: () => void; onAdded: (id: string) => void }) {
  const t = useTranslations('Leads');
  const [f, setF] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [duplicate, setDuplicate] = useState<Lead | null>(null);

  const close = () => {
    setF(EMPTY);
    setDuplicate(null);
    onClose();
  };

  const submit = async (force = false) => {
    setSaving(true);
    try {
      const r = await api<{ lead: Lead }>('/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: f.name,
          phone: f.phone,
          email: f.email,
          company: f.company,
          value: f.value === '' ? null : f.value,
          stage_id: f.stage_id || undefined,
          owner: f.mine ? 'me' : undefined,
          force,
        }),
      });
      if (f.note.trim()) await api(`/api/leads/${r.lead.id}/notes`, { method: 'POST', body: JSON.stringify({ body: f.note }) }).catch(() => undefined);
      toast.success(t('added'));
      setF(EMPTY);
      setDuplicate(null);
      onAdded(r.lead.id);
    } catch (err) {
      const e = err as Error & { status?: number; data?: { duplicate?: Lead } };
      if (e.status === 409 && e.data?.duplicate) setDuplicate(e.data.duplicate);
      else toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const field = (k: 'name' | 'phone' | 'email' | 'company' | 'value', type = 'text') => (
    <div className="space-y-1">
      <Label className="text-xs">{t(`field_${k}`)}</Label>
      <Input type={type} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} inputMode={k === 'value' ? 'decimal' : k === 'phone' ? 'tel' : undefined} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('addTitle')}</DialogTitle>
        </DialogHeader>
        {duplicate ? (
          <div className="space-y-3">
            <p className="text-sm text-foreground">{t('duplicateFound')}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => onAdded(duplicate.id)}>{t('openExisting')}</Button>
              <Button variant="outline" disabled={saving} onClick={() => void submit(true)}>
                {t('addAnyway')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {field('name')}
              {field('company')}
              {field('phone', 'tel')}
              {field('email', 'email')}
              {field('value')}
              <div className="space-y-1">
                <Label className="text-xs">{t('stage')}</Label>
                <select className={`${SELECT} w-full`} value={f.stage_id} onChange={(e) => setF((x) => ({ ...x, stage_id: e.target.value }))}>
                  <option value="">{t('firstStage')}</option>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <Textarea value={f.note} onChange={(e) => setF((x) => ({ ...x, note: e.target.value }))} placeholder={t('notePlaceholder')} rows={2} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.mine} onChange={(e) => setF((x) => ({ ...x, mine: e.target.checked }))} />
              {t('assignToMe')}
            </label>
            <p className="text-xs text-muted-foreground">{t('needPhoneOrEmail')}</p>
          </div>
        )}
        {!duplicate && (
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              {t('cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={saving || (!f.phone.trim() && !f.email.trim())}>
              {saving && <Loader2 className="size-4 animate-spin" />} {t('add')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
