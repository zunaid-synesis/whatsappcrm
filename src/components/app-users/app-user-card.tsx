'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, UserCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatDistanceToNow, format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { api } from '@/components/leads/shared';
import { AppUserPanel } from '@/components/app-users/app-user-panel';
import { getDateLocale } from '@/i18n/date-locale';
import type { AppUserMatchMethod } from '@/lib/app-users/contact-match';
import type { AppUserRow } from '@/lib/app-users/list';
import { cn } from '@/lib/utils';

interface Detail {
  user: AppUserRow & { properties: Record<string, unknown> };
  events: { id: string; name: string; occurred_at: string }[];
  summary: { name: string; count: number; seconds: number }[];
}

/** A short value for a profile property ("—" when empty). */
function short(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

/**
 * The sign-up (Mixpanel or your database) behind a chat or a lead, matched
 * by linked lead, phone number or email. Shows nothing when there is no
 * match or the person can't see App users / Accounts created.
 */
export function AppUserCard({ contactId, leadId, className }: { contactId?: string | null; leadId?: string | null; className?: string }) {
  const t = useTranslations('AppUserCard');
  const dateLocale = getDateLocale(useLocale());
  const [state, setState] = useState<{ key: string; method: AppUserMatchMethod; d: Detail } | { key: string; none: true } | null>(null);
  const [open, setOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const key = leadId ? `lead_id=${leadId}` : contactId ? `contact_id=${contactId}` : '';

  useEffect(() => {
    if (!key) return;
    let alive = true;
    (async () => {
      try {
        const m = await api<{ match: { id: string; method: AppUserMatchMethod } | null }>(`/api/app-users/match?${key}`, { cache: 'no-store' });
        if (!m.match) {
          if (alive) setState({ key, none: true });
          return;
        }
        const d = await api<Detail>(`/api/app-users/${m.match.id}`, { cache: 'no-store' });
        if (alive) setState({ key, method: m.match.method, d });
      } catch {
        if (alive) setState({ key, none: true });
      }
    })();
    return () => {
      alive = false;
    };
  }, [key, reload]);

  if (!state || state.key !== key || 'none' in state) return null;
  const { d, method } = state;
  const u = d.user;
  const props = Object.entries(u.properties ?? {}).slice(0, 6);
  const ago = (iso: string | null) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true, locale: dateLocale }) : '—');

  return (
    <div className={cn('rounded-lg border border-border p-3 text-sm', className)}>
      <div className="mb-2 flex items-center gap-2">
        <UserCheck className="size-4 shrink-0 text-primary" />
        <p className="min-w-0 flex-1 truncate font-medium">{t('title')}</p>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{t(`by_${method}`)}</span>
      </div>
      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p className="truncate text-sm text-foreground">{u.name || u.email || u.external_id}</p>
        {u.email && <p className="truncate">{u.email}</p>}
        <p>
          {t('signedUp', { when: u.signed_up_at ? format(new Date(u.signed_up_at), 'PP', { locale: dateLocale }) : '—' })} · {t('lastSeen', { ago: ago(u.last_seen_at) })}
        </p>
        <p>{u.source === 'mixpanel' ? 'Mixpanel' : t('database')}</p>
      </div>

      {d.summary.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {d.summary.slice(0, 4).map((s) => (
            <span key={s.name} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px]" title={s.name}>
              {s.name.length > 24 ? `${s.name.slice(0, 22)}…` : s.name} × {s.count}
            </span>
          ))}
        </div>
      )}

      {d.events.length > 0 && (
        <div className="mt-2">
          <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">{t('recent')}</p>
          <ul className="space-y-0.5 text-xs">
            {d.events.slice(0, 5).map((e) => (
              <li key={e.id} className="flex gap-2">
                <span className="min-w-0 flex-1 truncate">{e.name}</span>
                <span className="shrink-0 text-muted-foreground">{ago(e.occurred_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {props.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
          {props.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="max-w-28 truncate text-muted-foreground" title={k}>{k}</dt>
              <dd className="min-w-0 truncate" title={short(v)}>{short(v)}</dd>
            </div>
          ))}
        </dl>
      )}

      <Button size="sm" variant="ghost" className="mt-2 h-7 px-2" onClick={() => setOpen(true)}>
        <ExternalLink className="size-3.5" /> {t('openAll')}
      </Button>
      <AppUserPanel id={open ? u.id : null} onClose={() => setOpen(false)} onChanged={() => setReload((n) => n + 1)} />
    </div>
  );
}
