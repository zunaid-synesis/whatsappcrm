'use client';

import { useEffect, useState } from 'react';

/** My open tasks that are due or overdue (sidebar badge). Refreshes every minute and on 'wacrm:tasks'. */
export function useTasksDue(enabled: boolean): number {
  const [due, setDue] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const tick = () =>
      fetch('/api/tasks/stats')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { due?: number } | null) => {
          if (alive && d && typeof d.due === 'number') setDue(d.due);
        })
        .catch(() => undefined);
    void tick();
    const id = setInterval(tick, 60_000);
    window.addEventListener('wacrm:tasks', tick);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener('wacrm:tasks', tick);
    };
  }, [enabled]);
  return due;
}

/** Tell the badge (and other task lists) that tasks changed. */
export const tasksChanged = () => window.dispatchEvent(new Event('wacrm:tasks'));
