'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createClient } from '@/lib/supabase/client';
import { leadLabel } from '@/lib/leads/core';
import { SELECT, api, type Lead } from './shared';

interface Pipe {
  id: string;
  name: string;
  stages: { id: string; name: string; position: number }[];
}

/** Turn a lead into a deal in a pipeline. */
export function ConvertLeadDialog({ open, lead, onClose, onDone }: { open: boolean; lead: Lead; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('Leads');
  const [pipes, setPipes] = useState<Pipe[] | null>(null);
  const [pipelineId, setPipelineId] = useState('');
  const [stageId, setStageId] = useState('');
  const [title, setTitle] = useState('');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const db = createClient();
    Promise.all([db.from('pipelines').select('id, name').order('created_at'), db.from('pipeline_stages').select('id, name, position, pipeline_id').order('position')]).then(([p, s]) => {
      const list = ((p.data ?? []) as { id: string; name: string }[]).map((x) => ({
        ...x,
        stages: ((s.data ?? []) as { id: string; name: string; position: number; pipeline_id: string }[]).filter((st) => st.pipeline_id === x.id),
      }));
      setPipes(list);
      if (list[0]) {
        setPipelineId(list[0].id);
        setStageId(list[0].stages[0]?.id ?? '');
      }
    });
    setTitle(`${leadLabel(lead)}${lead.company ? ` · ${lead.company}` : ''}`);
    setValue(lead.value?.toString() ?? '');
  }, [open, lead]);

  const pipe = pipes?.find((p) => p.id === pipelineId);

  const submit = async () => {
    setSaving(true);
    try {
      await api(`/api/leads/${lead.id}/convert`, { method: 'POST', body: JSON.stringify({ pipeline_id: pipelineId, stage_id: stageId, title, value: value === '' ? null : value }) });
      toast.success(t('converted'));
      onDone();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('convertTitle')}</DialogTitle>
        </DialogHeader>
        {pipes === null ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        ) : pipes.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noPipelines')}</p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>{t('pipeline')}</Label>
              <select
                className={`${SELECT} w-full`}
                value={pipelineId}
                onChange={(e) => {
                  setPipelineId(e.target.value);
                  setStageId(pipes.find((p) => p.id === e.target.value)?.stages[0]?.id ?? '');
                }}
              >
                {pipes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label>{t('dealStage')}</Label>
              <select className={`${SELECT} w-full`} value={stageId} onChange={(e) => setStageId(e.target.value)}>
                {pipe?.stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label>{t('dealTitle')}</Label>
              <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('field_value')}</Label>
              <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={saving || !pipelineId || !stageId}>
            {saving && <Loader2 className="size-4 animate-spin" />} {t('convert')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
