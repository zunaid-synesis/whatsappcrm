'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Copy, Loader2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { formatDistanceToNow } from 'date-fns';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/components/leads/shared';
import { getDateLocale } from '@/i18n/date-locale';
import { STARTERS, type Starter } from '@/lib/email-templates/core';
import { cn } from '@/lib/utils';

interface Row {
  id: string;
  name: string;
  subject: string;
  mode: 'design' | 'html';
  updated_at: string;
  updated_by_name: string | null;
}

/** Email → Templates: the saved email templates. */
export function TemplatesView() {
  const t = useTranslations('EmailTemplates');
  const router = useRouter();
  const dateLocale = getDateLocale(useLocale());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const [starter, setStarter] = useState<Starter>('blank');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ templates: Row[]; canManage: boolean }>('/api/email/templates', { cache: 'no-store' })
      .then((r) => {
        setRows(r.templates);
        setCanManage(r.canManage);
      })
      .catch((err: Error) => toast.error(err.message));
  }, []);
  useEffect(load, [load]);

  const create = async () => {
    setBusy('new');
    try {
      const r = await api<{ id: string }>('/api/email/templates', { method: 'POST', body: JSON.stringify({ starter, name: name.trim() || t(`starter_${starter}`) }) });
      router.push(`/email/templates/${r.id}`);
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(null);
    }
  };
  const duplicate = async (id: string) => {
    setBusy(id);
    try {
      await api(`/api/email/templates/${id}/duplicate`, { method: 'POST' });
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const remove = async (r: Row) => {
    if (!window.confirm(t('confirmDelete', { name: r.name }))) return;
    setBusy(r.id);
    try {
      await api(`/api/email/templates/${r.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const shown = (rows ?? []).filter((r) => !q.trim() || `${r.name} ${r.subject}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <Link href="/email" className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label={t('backToEmail')}>
            <ArrowLeft className="size-4" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
            <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        {canManage && (
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" /> {t('newTemplate')}
          </Button>
        )}
      </div>

      <div className="relative w-72">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
        <Input className="h-9 pl-8" value={q} placeholder={t('search')} aria-label={t('search')} onChange={(e) => setQ(e.target.value)} />
      </div>

      {!rows ? (
        <Loader2 className="mx-auto mt-6 size-5 animate-spin text-muted-foreground" />
      ) : !rows.length ? (
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">{canManage ? t('emptyManage') : t('empty')}</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-3 py-2">{t('colName')}</th>
                <th className="px-3 py-2">{t('colSubject')}</th>
                <th className="px-3 py-2">{t('colEdited')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-3 py-2">
                    <Link href={`/email/templates/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    {r.mode === 'html' && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">HTML</span>}
                  </td>
                  <td className="max-w-72 truncate px-3 py-2 text-muted-foreground">{r.subject || '–'}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(r.updated_at), { addSuffix: true, locale: dateLocale })}
                    {r.updated_by_name && ` · ${r.updated_by_name}`}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <Link href={`/email/templates/${r.id}`} className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label={canManage ? t('edit') : t('view_preview')}>
                      <Pencil className="size-4" />
                    </Link>
                    {canManage && (
                      <>
                        <Button variant="ghost" size="icon-sm" aria-label={t('duplicate')} disabled={busy === r.id} onClick={() => void duplicate(r.id)}>
                          <Copy className="size-4" />
                        </Button>
                        <Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={t('delete')} disabled={busy === r.id} onClick={() => void remove(r)}>
                          <Trash2 className="size-4" />
                        </Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('newTemplate')}</DialogTitle>
          </DialogHeader>
          <Input value={name} maxLength={120} placeholder={t('name')} aria-label={t('name')} onChange={(e) => setName(e.target.value)} />
          <p className="text-xs font-medium text-muted-foreground">{t('startFrom')}</p>
          <div className="grid grid-cols-2 gap-2">
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={starter === s}
                onClick={() => setStarter(s)}
                className={cn('rounded-lg border p-3 text-left text-sm', starter === s ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted')}
              >
                <span className="block font-medium">{t(`starter_${s}`)}</span>
                <span className="block text-xs text-muted-foreground">{t(`starterHint_${s}`)}</span>
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t('cancel')}
            </Button>
            <Button disabled={busy === 'new'} onClick={() => void create()}>
              {busy === 'new' && <Loader2 className="size-4 animate-spin" />} {t('create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
