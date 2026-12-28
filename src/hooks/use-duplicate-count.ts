'use client';

import { useEffect, useState } from 'react';
import { DUPLICATES_CHANGED } from '@/components/duplicates/types';

/** Open duplicate suggestions (refreshed every few minutes and after a decision). */
export function useDuplicateCount(enabled: boolean): number {
  const [open, setOpen] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const tick = () =>
      fetch('/api/duplicates/count')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { open?: number } | null) => {
          if (alive && d && typeof d.open === 'number') setOpen(d.open);
        })
        .catch(() => undefined);
    void tick();
    const id = setInterval(tick, 180_000);
    window.addEventListener(DUPLICATES_CHANGED, tick);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener(DUPLICATES_CHANGED, tick);
    };
  }, [enabled]);
  return open;
}
