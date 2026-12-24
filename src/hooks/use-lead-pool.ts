'use client';

import { useEffect, useState } from 'react';

/** Leads waiting in the unassigned pool (refreshed every minute). */
export function useLeadPool(enabled: boolean): number {
  const [pool, setPool] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const tick = () =>
      fetch('/api/leads/stats')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { pool?: number } | null) => {
          if (alive && d && typeof d.pool === 'number') setPool(d.pool);
        })
        .catch(() => undefined);
    void tick();
    const id = setInterval(tick, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [enabled]);
  return pool;
}
