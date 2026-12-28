'use client';

import { useEffect, useState } from 'react';
import { Link2, Loader2, Plus, Search, Target, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Lead, LeadStage } from '@/lib/leads/core';
import { api } from '@/components/leads/shared';
import { customerChanged } from './use-customer';

interface ChatContact {
  id: string;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
}

/**
 * For a chat that wasn't recognised as a lead: create one tied to this
 * chat (type or paste the number the customer gave in the messages), or
 * link a lead that already exists under another number.
 */
export function AddLeadPanel({ contact, stages }: { contact: ChatContact; stages: LeadStage[] }) {
  const t = useTranslations('Customer.lead');
  const [mode, setMode] = useState<'idle' | 'create' | 'link'>('idle');

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-border px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Target className="size-3.5" /> {t('notLead')}
        </span>
        {mode !== 'idle' && (
          <Button variant="ghost" size="icon-xs" aria-label={t('close')} onClick={() => setMode('idle')}>
            <X className="size-3" />
          </Button>
        )}
      </div>
      {mode === 'idle' && (
        <div className="flex flex-wrap gap-1.5">
          <Button variant="outline" size="xs" onClick={() => setMode('create')}>
            <Plus className="size-3" /> {t('add')}
          </Button>
          <Button variant="outline" size="xs" onClick={() => setMode('link')}>
            <Link2 className="size-3" /> {t('linkExisting')}
          </Button>
        </div>
      )}
      {mode === 'create' && <CreateForm contact={contact} stages={stages} onLink={() => setMode('link')} />}
      {mode === 'link' && <LinkSearch contact={contact} />}
    </div>
  );
}

function CreateForm({ contact, stages, onLink }: { contact: ChatContact; stages: LeadStage[]; onLink: () => void }) {
  const t = useTranslations('Customer.lead');
  const [form, setForm] = useState({
    name: contact.name ?? '',
    phone: contact.phone ?? '',
    email: contact.email ?? '',
    company: contact.company ?? '',
    stage_id: stages[0]?.id ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [duplicate, setDuplicate] = useState<Lead | null>(null);

  const create = async () => {
    setBusy(true);
    setDuplicate(null);
    try {
      await api('/api/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim() || null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
          company: form.company.trim() || null,
          stage_id: form.stage_id || null,
          contact_id: contact.id,
          owner: 'me',
        }),
      });
      toast.success(t('added'));
      customerChanged(contact.id);
    } catch (e) {
      const err = e as Error & { status?: number; data?: { duplicate?: Lead } };
      if (err.status === 409 && err.data?.duplicate) setDuplicate(err.data.duplicate);
      else toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const linkDuplicate = async () => {
    if (!duplicate) return;
    setBusy(true);
    try {
      await api(`/api/leads/${duplicate.id}/link`, { method: 'POST', body: JSON.stringify({ contact_id: contact.id }) });
      toast.success(t('linked'));
      customerChanged(contact.id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = (key: 'name' | 'phone' | 'email' | 'company', type = 'text') => (
    <Input
      className="h-7 text-xs"
      type={type}
      placeholder={t(`field_${key}`)}
      aria-label={t(`field_${key}`)}
      value={form[key]}
      maxLength={key === 'phone' ? 40 : 200}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
    />
  );

  return (
    <div className="space-y-1.5">
      {field('name')}
      {field('phone', 'tel')}
      {field('email', 'email')}
      {field('company')}
      {stages.length > 0 && (
        <select
          className="h-7 w-full rounded-md border border-input bg-background px-2 text-xs"
          value={form.stage_id}
          aria-label={t('stage')}
          onChange={(e) => setForm({ ...form, stage_id: e.target.value })}
        >
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      <p className="text-[10px] text-muted-foreground">{t('createHint')}</p>
      {duplicate ? (
        <div className="space-y-1.5 rounded-md bg-amber-500/10 p-2 text-xs">
          <p>{t('duplicate', { name: duplicate.name || duplicate.phone || duplicate.email || '—' })}</p>
          <div className="flex gap-1.5">
            <Button size="xs" disabled={busy} onClick={() => void linkDuplicate()}>
              <Link2 className="size-3" /> {t('linkThis')}
            </Button>
            <Button size="xs" variant="ghost" onClick={onLink}>
              {t('searchOther')}
            </Button>
          </div>
        </div>
      ) : (
        <Button size="xs" className="w-full" disabled={busy || (!form.phone.trim() && !form.email.trim())} onClick={() => void create()}>
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />} {t('create')}
        </Button>
      )}
    </div>
  );
}

function LinkSearch({ contact }: { contact: ChatContact }) {
  const t = useTranslations('Customer.lead');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Lead[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      queueMicrotask(() => setResults(null));
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api<{ leads: Lead[] }>(`/api/leads?q=${encodeURIComponent(term)}`)
        .then((d) => live && setResults(d.leads.slice(0, 8)))
        .catch(() => live && setResults([]));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);

  const link = async (l: Lead) => {
    if (l.contact_id && l.contact_id !== contact.id && !window.confirm(t('confirmMove'))) return;
    setBusy(l.id);
    try {
      await api(`/api/leads/${l.id}/link`, { method: 'POST', body: JSON.stringify({ contact_id: contact.id }) });
      toast.success(t('linked'));
      customerChanged(contact.id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus
          className="h-7 pl-6 text-xs"
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchPlaceholder')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {results && results.length === 0 && <p className="text-xs text-muted-foreground">{t('noMatches')}</p>}
      {results?.map((l) => (
        <button
          key={l.id}
          type="button"
          disabled={!!busy}
          onClick={() => void link(l)}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-foreground">{l.name || l.phone || l.email}</span>
            <span className="block truncate text-muted-foreground">{[l.phone, l.email, l.company].filter(Boolean).join(' · ')}</span>
          </span>
          {busy === l.id ? <Loader2 className="size-3 animate-spin" /> : <Link2 className="size-3 shrink-0 text-primary" />}
        </button>
      ))}
    </div>
  );
}
