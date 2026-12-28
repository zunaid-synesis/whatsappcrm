'use client';

import { useEffect, useState } from 'react';

export const EMAIL_READ_EVENT = 'wacrm:email-read';

/** Received emails nobody has opened yet (refreshed every minute and when a thread is read). */
export function useEmailUnread(enabled: boolean): number {
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const tick = () =>
      fetch('/api/email/unread')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { unread?: number } | null) => {
          if (alive && d && typeof d.unread === 'number') setUnread(d.unread);
        })
        .catch(() => undefined);
    void tick();
    const id = setInterval(tick, 60_000);
    window.addEventListener(EMAIL_READ_EVENT, tick);
    return () => {
      alive = false;
      clearInterval(id);
      window.removeEventListener(EMAIL_READ_EVENT, tick);
    };
  }, [enabled]);
  return unread;
}
