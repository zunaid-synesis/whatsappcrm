'use client';

import { useEffect, useState } from 'react';
import { Check, Circle, Loader2, Pencil, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format, formatDistanceToNow } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { SELECT, api, memberName, toLocalInput, type Member } from '@/components/leads/shared';
import { tasksChanged } from '@/hooks/use-tasks-due';
import { getDateLocale } from '@/i18n/date-locale';
import { PRIORITIES, type Priority, type Task, type TaskType } from '@/lib/tasks/core';
import { cn } from '@/lib/utils';

export type TaskRow = Task & { about?: string | null };

let typesCache: Promise<TaskType[]> | null = null;
export function loadTaskTypes(fresh = false): Promise<TaskType[]> {
  if (fresh || !typesCache) typesCache = api<{ types: TaskType[] }>('/api/tasks/types', { cache: 'no-store' }).then((d) => d.types).catch((e) => ((typesCache = null), Promise.reject(e)));
  return typesCache;
}
export function useTaskTypes(): TaskType[] {
  const [types, setTypes] = useState<TaskType[]>([]);
  useEffect(() => {
    loadTaskTypes().then(setTypes).catch(() => undefined);
  }, []);
  return types;
}

export const PRIORITY_STYLE: Record<Priority, string> = {
  urgent: 'bg-red-500/15 text-red-600 dark:text-red-400',
  high: 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
  normal: 'bg-muted text-muted-foreground',
  low: 'bg-muted text-muted-foreground/70',
};

/** Add or edit a task. `fixed` pins the lead/contact (from the lead drawer). */
export function TaskDialog({
  open,
  onOpenChange,
  task,
  fixed,
  members,
  me,
  canAssign,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  task?: TaskRow | null;
  fixed?: { lead_id?: string | null; contact_id?: string | null; label?: string | null };
  members: Member[];
  me: string | null;
  canAssign: boolean;
  onSaved: (t: Task) => void;
}) {
  const t = useTranslations('Tasks');
  const types = useTaskTypes();
  const [typeId, setTypeId] = useState('');
  const [description, setDescription] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  const [assignee, setAssignee] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTypeId(task?.type_id ?? '');
    setDescription(task?.description ?? '');
    setDue(toLocalInput(task?.due_at ?? null));
    setPriority(task?.priority ?? 'normal');
    setAssignee(task ? (task.assignee_id ?? '') : (me ?? ''));
  }, [open, task, me]);
  useEffect(() => {
    if (open && !task && !typeId && types.length) setTypeId(types.find((x) => x.enabled)?.id ?? '');
  }, [open, task, typeId, types]);

  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        type_id: typeId || null,
        description,
        due_at: due ? new Date(due).toISOString() : null,
        priority,
      };
      if (canAssign || !task) body.assignee_id = canAssign ? assignee || null : me;
      if (!task && fixed) Object.assign(body, { lead_id: fixed.lead_id ?? null, contact_id: fixed.contact_id ?? null });
      const res = task
        ? await api<{ task: Task }>(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify(body) })
        : await api<{ task: Task }>('/api/tasks', { method: 'POST', body: JSON.stringify(body) });
      tasksChanged();
      onSaved(res.task);
      onOpenChange(false);
      toast.success(task ? t('saved') : t('added'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shownTypes = types.filter((x) => x.enabled || x.id === task?.type_id);
  const about = task?.about ?? fixed?.label;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{task ? t('editTask') : t('newTask')}</DialogTitle>
          {about && <DialogDescription>{t('about', { name: about })}</DialogDescription>}
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="task-type">{t('type')}</Label>
            <select id="task-type" className={SELECT} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">{t('noType')}</option>
              {shownTypes.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="task-desc">{t('description')}</Label>
            <Textarea id="task-desc" rows={3} maxLength={2000} value={description} placeholder={t('descriptionPlaceholder')} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="task-due">{t('due')}</Label>
              <Input id="task-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="task-priority">{t('priority')}</Label>
              <select id="task-priority" className={SELECT} value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`priority_${p}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {canAssign && (
            <div className="grid gap-1.5">
              <Label htmlFor="task-for">{t('for')}</Label>
              <select id="task-for" className={SELECT} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">{t('nobody')}</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.user_id === me ? t('you') : m.full_name || t('teammate')}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy || (!typeId && !description.trim())}>
              {busy && <Loader2 className="size-4 animate-spin" />} {task ? t('save') : t('add')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One task row: tick to complete, edit, delete. */
export function TaskItem({
  task,
  types,
  members,
  me,
  showAbout,
  readOnly,
  onChanged,
  onEdit,
  onOpenAbout,
}: {
  task: TaskRow;
  types: TaskType[];
  members: Member[];
  me: string | null;
  showAbout?: boolean;
  readOnly?: boolean;
  onChanged: () => void;
  onEdit: (t: TaskRow) => void;
  onOpenAbout?: (t: TaskRow) => void;
}) {
  const t = useTranslations('Tasks');
  const dateLocale = getDateLocale(useLocale());
  const [busy, setBusy] = useState(false);
  const type = types.find((x) => x.id === task.type_id);
  const open = task.status === 'open';
  const overdue = open && task.due_at && Date.parse(task.due_at) < Date.now();

  const run = async (method: 'PATCH' | 'DELETE', body?: unknown) => {
    setBusy(true);
    try {
      await api(`/api/tasks/${task.id}`, { method, body: body ? JSON.stringify(body) : undefined });
      tasksChanged();
      onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex items-start gap-3 py-2.5">
      <button
        type="button"
        disabled={readOnly || busy}
        onClick={() => void run('PATCH', { status: open ? 'done' : 'open' })}
        aria-label={open ? t('markDone') : t('reopen')}
        className={cn('mt-0.5 shrink-0 rounded-full text-muted-foreground transition-colors hover:text-primary disabled:opacity-50', !open && 'text-status-good')}
      >
        {busy ? <Loader2 className="size-5 animate-spin" /> : open ? <Circle className="size-5" /> : <Check className="size-5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {type && (
            <span className="inline-flex items-center gap-1 text-sm font-medium" style={{ color: type.color }}>
              <span className="size-2 rounded-full" style={{ background: type.color }} />
              <span className={cn(!open && 'line-through opacity-70')}>{type.name}</span>
            </span>
          )}
          {task.priority !== 'normal' && <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase', PRIORITY_STYLE[task.priority])}>{t(`priority_${task.priority}`)}</span>}
          {showAbout && task.about &&
            (task.lead_id && onOpenAbout ? (
              <button type="button" className="truncate text-sm text-foreground hover:underline" onClick={() => onOpenAbout(task)}>
                {task.about}
              </button>
            ) : (
              <span className="truncate text-sm text-foreground">{task.about}</span>
            ))}
        </div>
        {task.description && <p className={cn('whitespace-pre-wrap text-sm text-muted-foreground', !open && 'line-through')}>{task.description}</p>}
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          {task.due_at && (
            <span className={cn(overdue && 'font-medium text-red-600 dark:text-red-400')} title={format(new Date(task.due_at), 'PPpp', { locale: dateLocale })}>
              {open ? (overdue ? t('overdueBy', { when: formatDistanceToNow(new Date(task.due_at), { locale: dateLocale }) }) : format(new Date(task.due_at), 'PP p', { locale: dateLocale })) : null}
            </span>
          )}
          {!open && task.done_at && <span>{task.status === 'cancelled' ? t('cancelledOn', { when: format(new Date(task.done_at), 'PP', { locale: dateLocale }) }) : t('doneOn', { when: format(new Date(task.done_at), 'PP', { locale: dateLocale }) })}</span>}
          {task.assignee_id !== me && <span>{task.assignee_id ? t('forPerson', { name: memberName(members, task.assignee_id) ?? t('teammate') }) : t('nobody')}</span>}
        </p>
      </div>
      {!readOnly && (
        <div className="flex shrink-0 gap-0.5">
          {open ? (
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('editTask')} onClick={() => onEdit(task)}>
              <Pencil className="size-4" />
            </Button>
          ) : (
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('reopen')} onClick={() => void run('PATCH', { status: 'open' })}>
              <Undo2 className="size-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t('delete')}
            onClick={() => {
              if (window.confirm(t('confirmDelete'))) void run('DELETE');
            }}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      )}
    </li>
  );
}
