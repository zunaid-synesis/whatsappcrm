'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ListChecks, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SELECT, api, fetchMembers, type Member } from '@/components/leads/shared';
import { useAuth } from '@/hooks/use-auth';
import { TASK_VIEWS, type TaskView } from '@/lib/tasks/core';
import { cn } from '@/lib/utils';
import { TaskDialog, TaskItem, useTaskTypes, type TaskRow } from './shared';

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** CC4: Tasks — today, overdue, upcoming, no date, done; mine or the team's. */
export function TasksView() {
  const t = useTranslations('Tasks');
  const router = useRouter();
  const params = useSearchParams();
  const { user } = useAuth();
  const me = user?.id ?? null;
  const view = (TASK_VIEWS.includes(params.get('view') as TaskView) ? params.get('view') : 'today') as TaskView;
  const who = params.get('who') ?? 'me';
  const types = useTaskTypes();
  const [members, setMembers] = useState<Member[]>([]);
  const [data, setData] = useState<{ tasks: TaskRow[]; team: boolean; canAssign: boolean } | null>(null);
  const [counts, setCounts] = useState<Partial<Record<TaskView, number>>>({});
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [adding, setAdding] = useState(false);

  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params.toString());
    p.set(k, v);
    router.replace(`/tasks?${p.toString()}`, { scroll: false });
  };

  const load = useCallback(() => {
    const q = (v: TaskView) => `/api/tasks?view=${v}&who=${encodeURIComponent(who)}&tz=${encodeURIComponent(tz())}`;
    api<{ tasks: TaskRow[]; team: boolean; canAssign: boolean }>(q(view), { cache: 'no-store' })
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
    // Counts for the open tabs.
    Promise.all((['overdue', 'today', 'upcoming', 'nodate'] as TaskView[]).map((v) => api<{ tasks: TaskRow[] }>(q(v), { cache: 'no-store' }).then((d) => [v, d.tasks.length] as const)))
      .then((pairs) => setCounts(Object.fromEntries(pairs)))
      .catch(() => undefined);
  }, [view, who]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    fetchMembers().then(setMembers).catch(() => undefined);
    window.addEventListener('wacrm:tasks', load);
    return () => window.removeEventListener('wacrm:tasks', load);
  }, [load]);

  const tasks = useMemo(() => data?.tasks ?? [], [data]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 lg:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold">
            <ListChecks className="size-5" /> {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.team && (
            <select aria-label={t('whose')} className={SELECT} value={who} onChange={(e) => setParam('who', e.target.value)}>
              <option value="me">{t('mine')}</option>
              <option value="team">{t('everyone')}</option>
              <option value="none">{t('nobody')}</option>
              {members
                .filter((m) => m.user_id !== me)
                .map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name || t('teammate')}
                  </option>
                ))}
            </select>
          )}
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" /> {t('newTask')}
          </Button>
        </div>
      </div>

      <div role="tablist" className="flex flex-wrap gap-1 border-b border-border">
        {TASK_VIEWS.map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => setParam('view', v)}
            className={cn(
              '-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
              view === v ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`view_${v}`)}
            {!!counts[v] && (
              <span className={cn('rounded-full px-1.5 text-[10px] font-semibold', v === 'overdue' ? 'bg-red-500 text-white' : 'bg-muted text-muted-foreground')}>{counts[v]}</span>
            )}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="py-1">
          {!data ? (
            <Loader2 className="mx-auto my-8 size-5 animate-spin text-muted-foreground" />
          ) : tasks.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{t(`empty_${view}`)}</p>
          ) : (
            <ul className="divide-y divide-border">
              {tasks.map((task) => (
                <TaskItem
                  key={task.id}
                  task={task}
                  types={types}
                  members={members}
                  me={me}
                  showAbout
                  onChanged={load}
                  onEdit={setEditing}
                  onOpenAbout={(x) => x.lead_id && router.push(`/leads?lead=${x.lead_id}`)}
                />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <TaskDialog
        open={adding || editing !== null}
        onOpenChange={(o) => {
          if (!o) {
            setAdding(false);
            setEditing(null);
          }
        }}
        task={editing}
        members={members}
        me={me}
        canAssign={!!data?.canAssign}
        onSaved={load}
      />
    </div>
  );
}
