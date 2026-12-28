'use client';

import { useEffect, useState } from 'react';
import type { EmailRow } from '@/lib/email/core';

export type { EmailRow };

export interface EmailSetup {
  configured: boolean;
  from_email?: string;
  from_name?: string | null;
  receiving?: boolean;
}

export const EMAIL_SENT_EVENT = 'wacrm:email-sent';

let cached: Promise<EmailSetup> | null = null;

/** Is email set up for the workspace? Fetched once per page load. */
export function loadEmailSetup(refresh = false): Promise<EmailSetup> {
  if (!cached || refresh) {
    cached = fetch('/api/email/config', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<EmailSetup>) : { configured: false }))
      .catch(() => ({ configured: false }));
  }
  return cached;
}

export function useEmailSetup(): EmailSetup | null {
  const [setup, setSetup] = useState<EmailSetup | null>(null);
  useEffect(() => {
    let alive = true;
    void loadEmailSetup().then((s) => {
      if (alive) setSetup(s);
    });
    return () => {
      alive = false;
    };
  }, []);
  return setup;
}

export async function emailApi<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
