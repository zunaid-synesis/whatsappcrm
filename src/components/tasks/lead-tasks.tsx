'use client';

import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { api, type Member } from '@/components/leads/shared';
import { TaskDialog, TaskItem, useTaskTypes, type TaskRow } from './shared';

/** A lead's tasks (open first, then the latest done), with "Add task". */
export function LeadTasks({
  leadId,
  contactId,
  label,
  members,
  me,
  canWrite,
  onChanged,
}: {
  leadId: string;
  contactId: string | null;
  label: string;
  members: Member[];
  me: string | null;
  canWrite: boolean;
  onChanged?: () => void;
}) {
  const t = useTranslations('Tasks');
  const types = useTaskTypes();
  const [data, setData] = useState<{ tasks: TaskRow[]; canAssign: boolean } | null>(null);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(() => {
    api<{ tasks: TaskRow[]; canAssign: boolean }>(`/api/tasks?lead_id=${leadId}&who=team`, { cache: 'no-store' })
      .then(setData)
      .catch(() => undefined);
  }, [leadId]);
  useEffect(() => {
    load();
  }, [load]);

  const changed = () => {
    load();
    onChanged?.();
  };
  const tasks = data?.tasks ?? [];
  const open = tasks.filter((x) => x.status === 'open')
  const done = tasks.filter((x) => x.status !== 'open');

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-foreground">
          {t('title')} {open.length > 0 && <span className="text-muted-foreground">({open.length})</span>}
        </p>
        {canWrite && (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" /> {t('addTask')}
          </Button>
        )}
      </div>
      {open.length === 0 && <p className="text-xs text-muted-foreground">{t('noOpenTasks')}</p>}
      <ul className="divide-y divide-border">
        {[...open, ...(showDone ? done : [])].map((task) => (
          <TaskItem key={task.id} task={task} types={types} members={members} me={me} readOnly={!canWrite} onChanged={changed} onEdit={setEditing} />
        ))}
      </ul>
      {done.length > 0 && (
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowDone((v) => !v)}>
          {showDone ? t('hideDone') : t('showDone', { count: done.length })}
        </button>
      )}
      <TaskDialog
        open={adding || editing !== null}
        onOpenChange={(o) => {
          if (!o) {
            setAdding(false);
            setEditing(null);
          }
        }}
        task={editing}
        fixed={{ lead_id: leadId, contact_id: contactId, label }}
        members={members}
        me={me}
        canAssign={!!data?.canAssign}
        onSaved={changed}
      />
    </div>
  );
}
