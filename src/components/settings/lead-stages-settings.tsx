'use client';

import { useEffect, useState } from 'react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { STAGE_COLORS, type StageKind } from '@/lib/leads/core';
import { SettingsPanelHead } from './settings-panel-head';

interface Row {
  key: string;
  id?: string;
  name: string;
  color: string;
  kind: StageKind;
  lead_count: number;
}

const SELECT = 'h-8 rounded-md border border-input bg-background px-2 text-xs';

/** Settings → Lead stages: each workspace's own stages for the Leads page. */
export function LeadStagesSettings() {
  const t = useTranslations('LeadStages');
  const canEdit = useCan('edit-settings');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const load = () =>
    fetch('/api/leads/stages')
      .then((r) => r.json())
      .then((d: { stages?: (Omit<Row, 'key'> & { id: string })[] }) => {
        setRows((d.stages ?? []).map((s) => ({ ...s, key: s.id })));
        setDirty(false);
      })
      .catch(() => setRows([]));

  useEffect(() => {
    void load();
  }, []);

  const update = (key: string, patch: Partial<Row>) => {
    setRows((list) => list?.map((r) => (r.key === key ? { ...r, ...patch } : r)) ?? null);
    setDirty(true);
  };

  const remove = (row: Row) => {
    if (row.lead_count > 0 && !window.confirm(t('removeConfirm', { name: row.name, count: row.lead_count }))) return;
    setRows((list) => list?.filter((r) => r.key !== row.key) ?? null);
    setDirty(true);
  };

  const add = () => {
    setRows((list) => [
      ...(list ?? []),
      { key: `new-${Date.now()}`, name: '', color: STAGE_COLORS[(list?.length ?? 0) % STAGE_COLORS.length], kind: 'open', lead_count: 0 },
    ]);
    setDirty(true);
  };

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setRows((list) => {
      if (!list) return list;
      const from = list.findIndex((r) => r.key === e.active.id);
      const to = list.findIndex((r) => r.key === e.over!.id);
      return arrayMove(list, from, to);
    });
    setDirty(true);
  };

  const save = async () => {
    if (!rows) return;
    setSaving(true);
    try {
      const res = await fetch('/api/leads/stages', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stages: rows.map((r) => ({ id: r.id, name: r.name, color: r.color, kind: r.kind })) }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error || res.statusText);
      toast.success(t('saved'));
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          canEdit && rows ? (
            <Button onClick={() => void save()} disabled={!dirty || saving}>
              {saving && <Loader2 className="size-4 animate-spin" />} {t('save')}
            </Button>
          ) : undefined
        }
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('stagesCard')}</CardTitle>
          <CardDescription>{t('stagesCardDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {rows === null ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
                <div className="space-y-2">
                  {rows.map((r) => (
                    <StageRow key={r.key} row={r} canEdit={canEdit} onChange={(p) => update(r.key, p)} onRemove={() => remove(r)} />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}
          {canEdit && rows && (
            <Button variant="outline" size="sm" onClick={add} disabled={rows.length >= 20}>
              <Plus className="size-4" /> {t('add')}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{t('kindHint')}</p>
        </CardContent>
      </Card>
    </section>
  );
}

function StageRow({ row, canEdit, onChange, onRemove }: { row: Row; canEdit: boolean; onChange: (p: Partial<Row>) => void; onRemove: () => void }) {
  const t = useTranslations('LeadStages');
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.key, disabled: !canEdit });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/50 p-2"
    >
      {canEdit && (
        <button type="button" className="cursor-grab text-muted-foreground" aria-label={t('drag')} {...attributes} {...listeners}>
          <GripVertical className="size-4" />
        </button>
      )}
      <div className="flex gap-1">
        {STAGE_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            disabled={!canEdit}
            onClick={() => onChange({ color: c })}
            className="size-4 rounded-full border-2"
            style={{ backgroundColor: c, borderColor: row.color === c ? 'var(--foreground)' : 'transparent' }}
            aria-label={t('pickColor', { color: c })}
          />
        ))}
      </div>
      <Input
        value={row.name}
        disabled={!canEdit}
        maxLength={60}
        onChange={(e) => onChange({ name: e.target.value })}
        placeholder={t('namePlaceholder')}
        aria-label={t('namePlaceholder')}
        className="h-8 min-w-[10rem] flex-1"
      />
      <select className={SELECT} value={row.kind} disabled={!canEdit} onChange={(e) => onChange({ kind: e.target.value as StageKind })} aria-label={t('kind')}>
        <option value="open">{t('kindOpen')}</option>
        <option value="won">{t('kindWon')}</option>
        <option value="lost">{t('kindLost')}</option>
      </select>
      <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">{t('leadCount', { count: row.lead_count })}</span>
      {canEdit && (
        <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={t('remove')}>
          <Trash2 className="size-4" />
        </Button>
      )}
    </div>
  );
}
