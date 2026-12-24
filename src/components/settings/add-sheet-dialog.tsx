'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { COLUMN_TARGETS, type ColumnTarget } from '@/lib/leads/import';
import { SELECT, api, type Member, type StageWithCount } from '@/components/leads/shared';
import type { Tag } from './lead-sources-settings';

interface Preview {
  spreadsheet: string;
  title: string;
  tabs: string[];
  headers?: string[];
  sample?: string[][];
  rowCount?: number;
  mapping?: ColumnTarget[];
}

/** Connect one tab of a Google Sheet: link → tab → columns and rules. */
export function AddSheetDialog({
  stages,
  members,
  tags,
  onClose,
  onAdded,
}: {
  stages: StageWithCount[];
  members: Member[];
  tags: Tag[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const t = useTranslations('LeadSources');
  const ti = useTranslations('Leads.import');
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tab, setTab] = useState('');
  const [targets, setTargets] = useState<ColumnTarget[]>([]);
  const [idColumn, setIdColumn] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [stageId, setStageId] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [tagId, setTagId] = useState('');
  const [loading, setLoading] = useState(false);

  const look = async (chosenTab?: string) => {
    setLoading(true);
    try {
      const p = await api<Preview>('/api/leads/sources/google/sheet', {
        method: 'POST',
        body: JSON.stringify({ spreadsheet: link, tab: chosenTab }),
      });
      setPreview(p);
      const nextTab = chosenTab ?? (p.tabs.length === 1 ? p.tabs[0] : '');
      if (!chosenTab && nextTab) {
        // One tab: go straight to its columns.
        setTab(nextTab);
        setLoading(false);
        return look(nextTab);
      }
      if (p.headers && p.mapping) {
        setTargets(p.mapping);
        const id = p.headers.findIndex((h) => /^(id|lead id|leadgen id)$/i.test(h.trim()));
        setIdColumn(id >= 0 ? id : null);
        setName(`${p.title} – ${chosenTab}`.slice(0, 200));
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const hasContact = targets.includes('phone') || targets.includes('email');

  const save = async () => {
    if (!preview?.headers) return;
    setLoading(true);
    try {
      await api('/api/leads/sources', {
        method: 'POST',
        body: JSON.stringify({
          spreadsheet: preview.spreadsheet,
          sheet_name: tab,
          name,
          mapping: { headers: preview.headers, targets, idColumn },
          stage_id: stageId || null,
          owner_id: ownerId || null,
          tag_id: tagId || null,
        }),
      });
      toast.success(t('sheetAdded'));
      onAdded();
    } catch (err) {
      toast.error((err as Error).message);
      setLoading(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('addSheetTitle')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="sheet-link">{t('sheetLink')}</Label>
            <div className="flex gap-2">
              <Input
                id="sheet-link"
                value={link}
                onChange={(e) => {
                  setLink(e.target.value);
                  setPreview(null);
                }}
                placeholder="https://docs.google.com/spreadsheets/d/…"
              />
              <Button variant="outline" disabled={loading || !link.trim()} onClick={() => void look()}>
                {loading && !preview ? <Loader2 className="size-4 animate-spin" /> : t('open')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('sheetLinkHint')}</p>
          </div>

          {preview && preview.tabs.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="sheet-tab">{t('tab')}</Label>
              <select
                id="sheet-tab"
                className={`${SELECT} w-full`}
                value={tab}
                onChange={(e) => {
                  setTab(e.target.value);
                  if (e.target.value) void look(e.target.value);
                }}
              >
                <option value="">{t('chooseTab')}</option>
                {preview.tabs.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </div>
          )}

          {preview?.headers && (
            <>
              {preview.headers.length === 0 ? (
                <p className="text-sm text-destructive">{t('emptyTab')}</p>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">
                    {ti('matchColumns')} <span className="font-normal text-muted-foreground">· {t('rowsNow', { count: preview.rowCount ?? 0 })}</span>
                  </p>
                  <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-md border border-border p-2">
                    {preview.headers.map((h, i) => (
                      <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm">{h || `#${i + 1}`}</p>
                          <p className="truncate text-xs text-muted-foreground">{preview.sample?.[0]?.[i] ?? ''}</p>
                        </div>
                        <select
                          className={SELECT}
                          value={targets[i] ?? 'skip'}
                          onChange={(e) => setTargets((m) => m.map((x, j) => (j === i ? (e.target.value as ColumnTarget) : x)))}
                          aria-label={h}
                        >
                          {COLUMN_TARGETS.map((c) => (
                            <option key={c} value={c}>
                              {ti(`target_${c}`)}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                  {!hasContact && <p className="text-xs text-destructive">{ti('needContactColumn')}</p>}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="sheet-name">{t('sourceName')}</Label>
                  <Input id="sheet-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
                </div>
                <label className="space-y-1.5 text-sm">
                  <span className="font-medium">{t('idColumn')}</span>
                  <select className={`${SELECT} w-full`} value={idColumn ?? ''} onChange={(e) => setIdColumn(e.target.value === '' ? null : Number(e.target.value))}>
                    <option value="">{t('idColumnNone')}</option>
                    {preview.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `#${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-medium">{t('startStage')}</span>
                  <select className={`${SELECT} w-full`} value={stageId} onChange={(e) => setStageId(e.target.value)}>
                    <option value="">{t('firstStage')}</option>
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-medium">{t('assignTo')}</span>
                  <select className={`${SELECT} w-full`} value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                    <option value="">{t('pool')}</option>
                    {members.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.full_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1.5 text-sm">
                  <span className="font-medium">{t('tag')}</span>
                  <select className={`${SELECT} w-full`} value={tagId} onChange={(e) => setTagId(e.target.value)}>
                    <option value="">{t('noTag')}</option>
                    {tags.map((tg) => (
                      <option key={tg.id} value={tg.id}>
                        {tg.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="text-xs text-muted-foreground">{t('sheetHowItWorks')}</p>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {ti('close')}
          </Button>
          <Button disabled={loading || !preview?.headers?.length || !hasContact || !name.trim()} onClick={() => void save()}>
            {loading && preview?.headers && <Loader2 className="size-4 animate-spin" />}
            {t('connectSheet')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
