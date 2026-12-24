'use client';

import type { Lead, LeadStage } from '@/lib/leads/core';

export type { Lead, LeadStage };

export interface Member {
  user_id: string;
  full_name: string;
}

export interface StageWithCount extends LeadStage {
  lead_count: number;
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } : init?.headers,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    const err = new Error(data.error || res.statusText) as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const fetchStages = () => api<{ stages: StageWithCount[] }>('/api/leads/stages').then((d) => d.stages);
export const fetchMembers = () =>
  api<{ members: Member[] }>('/api/account/members', { cache: 'no-store' }).then((d) => d.members.map((m) => ({ user_id: m.user_id, full_name: m.full_name })));

export function memberName(members: Member[], id: string | null): string | null {
  if (!id) return null;
  return members.find((m) => m.user_id === id)?.full_name || null;
}

/** Value for <input type="datetime-local"> in the browser's time zone. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const SELECT = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
