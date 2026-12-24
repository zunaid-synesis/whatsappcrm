'use client';

import { useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { COLUMN_TARGETS, buildRows, cellText, guessMapping, parseCsvGrid, rowProblem, type ColumnTarget } from '@/lib/leads/import';
import { SELECT, api, type StageWithCount } from './shared';

const BATCH = 200;
const MAX_ROWS = 10_000;

interface Sheet {
  fileName: string;
  headers: string[];
  rows: string[][];
}

interface Result {
  created: number;
  merged: number;
  skipped: number;
  invalid: { row: number; error: string }[];
}

async function readFile(file: File): Promise<string[][]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const data = await readSheet(file);
    return data.map((r) => r.map(cellText)).filter((r) => r.some((c) => c !== ''));
  }
  return parseCsvGrid(await file.text());
}

/** Import leads from an Excel (.xlsx) or CSV file, with column matching and a preview. */
export function ImportLeadsDialog({ open, stages, onClose, onDone }: { open: boolean; stages: StageWithCount[]; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('Leads.import');
  const tl = useTranslations('Leads');
  const fileRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<ColumnTarget[]>([]);
  const [stageId, setStageId] = useState('');
  const [onDuplicate, setOnDuplicate] = useState<'merge' | 'skip'>('merge');
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const reset = () => {
    setSheet(null);
    setMapping([]);
    setResult(null);
    setProgress(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const close = () => {
    if (progress && !result) return;
    reset();
    onClose();
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(xlsx|csv|txt)$/i.test(file.name)) {
      toast.error(t('badType'));
      return;
    }
    setReading(true);
    try {
      const grid = await readFile(file);
      if (grid.length < 2) throw new Error(t('empty'));
      const headers = grid[0].map((h, i) => h || `Column ${i + 1}`);
      const rows = grid.slice(1, MAX_ROWS + 1);
      setSheet({ fileName: file.name, headers, rows });
      setMapping(guessMapping(headers));
      if (grid.length - 1 > MAX_ROWS) toast.warning(t('tooMany', { max: MAX_ROWS }));
    } catch (err) {
      toast.error((err as Error).message || t('readFailed'));
    } finally {
      setReading(false);
    }
  };

  const built = useMemo(() => (sheet ? buildRows(sheet.headers, sheet.rows, mapping) : []), [sheet, mapping]);
  const problems = useMemo(() => built.filter((r) => rowProblem(r)).length, [built]);
  const hasContactColumn = mapping.includes('phone') || mapping.includes('email');

  const run = async () => {
    if (!sheet) return;
    const total = built.length;
    const sum: Result = { created: 0, merged: 0, skipped: 0, invalid: [] };
    setProgress({ done: 0, total });
    try {
      for (let i = 0; i < total; i += BATCH) {
        const r = await api<Result>('/api/leads/import', {
          method: 'POST',
          body: JSON.stringify({ file_name: sheet.fileName, stage_id: stageId || undefined, on_duplicate: onDuplicate, first_row: i + 2, rows: built.slice(i, i + BATCH) }),
        });
        sum.created += r.created;
        sum.merged += r.merged;
        sum.skipped += r.skipped;
        sum.invalid.push(...r.invalid);
        setProgress({ done: Math.min(i + BATCH, total), total });
      }
    } catch (err) {
      toast.error((err as Error).message);
    }
    setResult(sum);
    onDone();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>

        {result ? (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <CheckCircle2 className="size-4 text-emerald-600" /> {t('done')}
            </p>
            <ul className="space-y-1 text-sm">
              <li>{t('resultCreated', { count: result.created })}</li>
              <li>{t('resultMerged', { count: result.merged })}</li>
              <li>{t('resultSkipped', { count: result.skipped })}</li>
              <li>{t('resultInvalid', { count: result.invalid.length })}</li>
            </ul>
            {result.invalid.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-md border border-border p-2 text-xs text-muted-foreground">
                {result.invalid.slice(0, 200).map((x) => (
                  <p key={x.row}>{t('rowError', { row: x.row, error: x.error })}</p>
                ))}
              </div>
            )}
          </div>
        ) : !sheet ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="flex w-full flex-col items-center gap-2 rounded-lg border-2 border-dashed border-border p-8 text-center hover:border-primary/50"
              disabled={reading}
            >
              {reading ? <Loader2 className="size-6 animate-spin text-muted-foreground" /> : <FileSpreadsheet className="size-8 text-muted-foreground" />}
              <span className="text-sm font-medium text-foreground">{t('pick')}</span>
              <span className="text-xs text-muted-foreground">{t('pickHint')}</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(e) => void pick(e.target.files?.[0])}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{t('fileSummary', { file: sheet.fileName, count: sheet.rows.length })}</p>
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-foreground">{t('matchColumns')}</p>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {sheet.headers.map((h, i) => (
                  <label key={i} className="flex items-center gap-2 rounded-md border border-border px-2 py-1">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-foreground">{h}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{sheet.rows[0]?.[i] ?? ''}</span>
                    </span>
                    <select
                      className="h-8 rounded-md border border-input bg-background px-1 text-xs"
                      value={mapping[i]}
                      onChange={(e) => setMapping((m) => m.map((x, j) => (j === i ? (e.target.value as ColumnTarget) : x)))}
                    >
                      {COLUMN_TARGETS.map((c) => (
                        <option key={c} value={c}>
                          {t(`target_${c}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {!hasContactColumn && <p className="text-xs text-red-600">{t('needContactColumn')}</p>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span className="text-xs text-muted-foreground">{t('startStage')}</span>
                <select className={`${SELECT} w-full`} value={stageId} onChange={(e) => setStageId(e.target.value)}>
                  <option value="">{tl('firstStage')}</option>
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="text-xs text-muted-foreground">{t('duplicates')}</span>
                <select className={`${SELECT} w-full`} value={onDuplicate} onChange={(e) => setOnDuplicate(e.target.value as 'merge' | 'skip')}>
                  <option value="merge">{t('dupMerge')}</option>
                  <option value="skip">{t('dupSkip')}</option>
                </select>
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              {t('previewLine', { ok: built.length - problems, bad: problems })} {t('poolNote')}
            </p>
            {progress && (
              <div className="space-y-1">
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary transition-all" style={{ width: `${(progress.done / Math.max(progress.total, 1)) * 100}%` }} />
                </div>
                <p className="text-xs text-muted-foreground">{t('progress', { done: progress.done, total: progress.total })}</p>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {result ? (
            <Button onClick={close}>{t('close')}</Button>
          ) : sheet ? (
            <>
              <Button variant="outline" onClick={reset} disabled={!!progress}>
                {t('otherFile')}
              </Button>
              <Button onClick={() => void run()} disabled={!!progress || !hasContactColumn || built.length - problems === 0}>
                {progress ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {t('start', { count: built.length - problems })}
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={close}>
              {tl('cancel')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
