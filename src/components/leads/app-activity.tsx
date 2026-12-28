'use client';

import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface Value {
  value_bool: boolean | null;
  value_num: number | null;
  value_time: string | null;
  value_text: string | null;
}

interface Item {
  field_id: string;
  label: string;
  kind: string;
  value: Value | null;
}

function show(v: Value | null, t: (k: string) => string): string {
  if (!v) return '—';
  if (v.value_time) return new Date(v.value_time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  if (v.value_bool !== null) return v.value_bool ? t('yes') : t('no');
  if (v.value_num !== null) return v.value_num.toLocaleString();
  return v.value_text ?? '—';
}

/** The lead's app activity (Mixpanel / webhook fields). Hidden when no fields are set up. */
export function AppActivity({ leadId }: { leadId: string }) {
  const t = useTranslations('AppActivity');
  const [data, setData] = useState<{ items: Item[]; updated_at: string | null } | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/leads/${leadId}/activity`)
      .then((r) => (r.ok ? r.json() : { items: [], updated_at: null }))
      .then((d) => live && setData(d))
      .catch(() => live && setData({ items: [], updated_at: null }));
    return () => {
      live = false;
    };
  }, [leadId]);

  if (!data?.items.length) return null;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <Activity className="size-4" /> {t('title')}
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
        {data.items.map((i) => (
          <div key={i.field_id} className="min-w-0">
            <dt className="truncate text-xs text-muted-foreground">{i.label}</dt>
            <dd className="truncate">{show(i.value, t)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[11px] text-muted-foreground">
        {data.updated_at ? t('updated', { when: new Date(data.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('notYet')}
      </p>
    </div>
  );
}
