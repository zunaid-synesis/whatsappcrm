'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { api } from '@/components/leads/shared';

export interface PickedTemplate {
  id: string;
  name: string;
  subject: string;
  html: string;
}

/** "Use a template" dropdown for the email windows. Hands back the template's subject and the HTML it sends. */
export function TemplatePicker({ value, onPick, className }: { value: string | null; onPick: (t: PickedTemplate | null) => void; className?: string }) {
  const t = useTranslations('EmailTemplates');
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    api<{ templates: { id: string; name: string }[] }>('/api/email/templates', { cache: 'no-store' })
      .then((r) => setList(r.templates))
      .catch(() => setList([]));
  }, []);
  const pick = async (id: string) => {
    if (!id) return onPick(null);
    setLoading(true);
    try {
      const r = await api<{ template: { id: string; name: string; subject: string }; sendHtml: string }>(`/api/email/templates/${id}`, { cache: 'no-store' });
      onPick({ id: r.template.id, name: r.template.name, subject: r.template.subject, html: r.sendHtml });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };
  if (list && !list.length) return null;
  return (
    <select
      className={className ?? 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'}
      aria-label={t('useTemplate')}
      disabled={!list || loading}
      value={value ?? ''}
      onChange={(e) => void pick(e.target.value)}
    >
      <option value="">{loading ? t('loading') : t('noTemplate')}</option>
      {(list ?? []).map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}
