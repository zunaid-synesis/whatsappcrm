'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Lead, LeadStage } from '@/lib/leads/core';
import type { CustomerNote } from '@/lib/customer/core';
import { CALL_LOGGED_EVENT } from '@/lib/calls/pending';
import { api, fetchMembers, type Member } from '@/components/leads/shared';

export interface CustomerTag {
  id: string;
  name: string;
  color: string;
}

export interface CustomerData {
  lead: Lead | null;
  stages: LeadStage[];
  leadCount: number;
  notes: CustomerNote[];
  tags: CustomerTag[];
}

/** Fired after anything about a customer changes (note, stage, tag). */
export const CUSTOMER_CHANGED_EVENT = 'wacrm:customer-changed';

export function customerChanged(contactId: string): void {
  window.dispatchEvent(new CustomEvent(CUSTOMER_CHANGED_EVENT, { detail: { contactId } }));
}

const inflight = new Map<string, Promise<CustomerData>>();

function fetchCustomer(contactId: string, fresh: boolean): Promise<CustomerData> {
  const hit = inflight.get(contactId);
  if (hit && !fresh) return hit;
  const p = api<CustomerData>(`/api/customers/${contactId}`, { cache: 'no-store' });
  inflight.set(contactId, p);
  // Drop the shared promise shortly after it settles: the panel and the
  // chat header loading at the same time share one request.
  void p.finally(() => setTimeout(() => inflight.get(contactId) === p && inflight.delete(contactId), 1500)).catch(() => undefined);
  return p;
}

/** The customer's lead, notes and tags, kept fresh across the page. */
export function useCustomer(contactId: string | null | undefined) {
  const [data, setData] = useState<CustomerData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (fresh = false) => {
      if (!contactId) return;
      fetchCustomer(contactId, fresh)
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((e: Error) => setError(e.message));
    },
    [contactId],
  );

  useEffect(() => {
    queueMicrotask(() => setData(null));
    load();
    const onChange = (e: Event) => {
      const id = (e as CustomEvent<{ contactId?: string }>).detail?.contactId;
      if (!id || id === contactId) load(true);
    };
    const onCall = () => load(true);
    window.addEventListener(CUSTOMER_CHANGED_EVENT, onChange);
    window.addEventListener(CALL_LOGGED_EVENT, onCall);
    return () => {
      window.removeEventListener(CUSTOMER_CHANGED_EVENT, onChange);
      window.removeEventListener(CALL_LOGGED_EVENT, onCall);
    };
  }, [contactId, load]);

  return { data, error, reload: () => load(true) };
}

let membersCache: Promise<Member[]> | null = null;

/** Team members (names for notes and owners), loaded once per page. */
export function useMembers(): Member[] {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    membersCache ??= fetchMembers().catch(() => {
      membersCache = null;
      return [];
    });
    let alive = true;
    void membersCache.then((m) => alive && setMembers(m));
    return () => {
      alive = false;
    };
  }, []);
  return members;
}
