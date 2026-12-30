'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { TemplatePicker, type PickedTemplate } from '@/components/email-templates/template-picker';
import { HtmlFrame } from '@/components/email-templates/html-frame';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/components/leads/shared';
import type { SkipReason } from '@/lib/bulk-email/core';
import type { FilterDefinition } from '@/lib/filters/core';
import type { AppUserFilter } from '@/lib/app-users/audience';

interface Preview {
  total: number;
  sending: number;
  skipped: Record<SkipReason, number>;
  samples: { to: string; name: string | null; subject: string; body: string }[];
  emailReady: boolean;
  from: { email: string; name: string | null } | null;
  limit: number;
  sent24h: number;
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const FIELDS = ['contact.first_name|there', 'contact.name', 'contact.company', 'contact.email'];

/** CC12: write one email for a list of leads, check who gets it, send in batches. */
export function BulkEmailDialog({
  open,
  onOpenChange,
  definition,
  ids,
  count,
  appIds,
  appFilter,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  definition?: FilterDefinition;
  ids?: string[];
  count: number;
  /** App users (Accounts created, App users): picked ids, or a filter. */
  appIds?: string[];
  appFilter?: AppUserFilter;
}) {
  const t = useTranslations('BulkEmail');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [tpl, setTpl] = useState<PickedTemplate | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  const [editHtml, setEditHtml] = useState(false);
  const tt = useTranslations('EmailTemplates');
  const pickTemplate = (p: PickedTemplate | null) => {
    setTpl(p);
    setHtml(p ? p.html : null);
    setEditHtml(false);
    if (p?.subject && (!subject.trim() || window.confirm(tt('replaceSubject')))) setSubject(p.subject);
  };
  const content = () => (html !== null ? { html, template_id: tpl?.id ?? null } : { body });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);

  const target = () =>
    appIds || appFilter
      ? { audience: 'app_users', ...(appIds ? { app_ids: appIds } : { app_filter: appFilter }), tz: tz() }
      : { ...(definition ? { definition } : {}), ...(ids ? { ids } : {}), tz: tz() };
  const close = (o: boolean) => {
    if (!o) {
      setPreview(null);
      setSentId(null);
    }
    onOpenChange(o);
  };
  const check = async () => {
    setBusy('check');
    try {
      setPreview(await api<Preview>('/api/email/campaigns/preview', { method: 'POST', body: JSON.stringify({ ...target(), subject, ...content() }) }));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const send = async () => {
    if (!preview || !window.confirm(t('confirmSend', { count: preview.sending }))) return;
    setBusy('send');
    try {
      const r = await api<{ id: string }>('/api/email/campaigns', { method: 'POST', body: JSON.stringify({ ...target(), subject, ...content() }) });
      setSentId(r.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const insert = (f: string) => setBody((b) => `${b}{{${f}}}`);
  const room = preview ? Math.max(0, preview.limit - preview.sent24h) : 0;
  const skippedTotal = preview ? Object.values(preview.skipped).reduce((s, n) => s + n, 0) : 0;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('desc', { count })}</DialogDescription>
        </DialogHeader>
        {sentId ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium">{t('started')}</p>
            <p className="text-muted-foreground">{t('startedHint')}</p>
            <Link href="/email/bulk" className="text-primary hover:underline">
              {t('seeProgress')}
            </Link>
          </div>
        ) : preview ? (
          <div className="space-y-3 text-sm">
            {!preview.emailReady && (
              <p className="rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                {t('notSetUp')}{' '}
                <Link href="/settings?tab=email" className="underline">
                  {t('openSettings')}
                </Link>
              </p>
            )}
            <p>
              <span className="font-semibold">{t('willSend', { count: preview.sending })}</span>
              {preview.from && <span className="text-muted-foreground"> · {t('fromLine', { from: preview.from.name ? `${preview.from.name} <${preview.from.email}>` : preview.from.email })}</span>}
            </p>
            {skippedTotal > 0 && (
              <ul className="list-inside list-disc text-xs text-muted-foreground">
                {(Object.entries(preview.skipped) as [SkipReason, number][])
                  .filter(([, n]) => n > 0)
                  .map(([k, n]) => (
                    <li key={k}>{t(`skip.${k}`, { count: n })}</li>
                  ))}
              </ul>
            )}
            {preview.sending > room && <p className="text-xs text-amber-700 dark:text-amber-400">{t('overLimit', { room, limit: preview.limit })}</p>}
            {preview.samples.map((s) => (
              <div key={s.to} className="space-y-1 rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">{t('to', { to: s.name ? `${s.name} <${s.to}>` : s.to })}</p>
                <p className="font-medium">{s.subject}</p>
                <p className="whitespace-pre-wrap text-sm">{s.body}</p>
                <p className="text-xs text-muted-foreground">{t('footerNote')}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            <TemplatePicker value={tpl?.id ?? null} onPick={pickTemplate} />
            <Input value={subject} maxLength={500} placeholder={t('subject')} aria-label={t('subject')} onChange={(e) => setSubject(e.target.value)} />
            {html !== null ? (
              <div className="space-y-1">
                <div className="flex justify-end gap-1">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditHtml((v) => !v)}>
                    {editHtml ? tt('showPreview') : tt('editHtml')}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => pickTemplate(null)}>
                    {tt('plainInstead')}
                  </Button>
                </div>
                {editHtml ? (
                  <Textarea value={html} rows={12} spellCheck={false} className="font-mono text-xs" maxLength={500000} onChange={(e) => setHtml(e.target.value)} />
                ) : (
                  <div className="max-h-96 overflow-y-auto rounded-md border border-border">
                    <HtmlFrame html={html} title={tt('view_preview')} />
                  </div>
                )}
              </div>
            ) : (
              <Textarea rows={10} value={body} maxLength={50000} placeholder={t('bodyPlaceholder')} aria-label={t('body')} onChange={(e) => setBody(e.target.value)} />
            )}
            <div className={html !== null ? 'hidden' : 'flex flex-wrap items-center gap-1 text-xs text-muted-foreground'}>
              {t('insert')}
              {FIELDS.map((f) => (
                <button key={f} type="button" className="rounded bg-muted px-1.5 py-0.5 font-mono hover:bg-muted/70" onClick={() => insert(f)}>
                  {`{{${f}}}`}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t('composeHint')}</p>
          </div>
        )}
        <DialogFooter>
          {sentId ? (
            <Button onClick={() => close(false)}>{t('close')}</Button>
          ) : preview ? (
            <>
              <Button variant="outline" onClick={() => setPreview(null)}>
                {t('edit')}
              </Button>
              <Button disabled={busy === 'send' || !preview.sending || !preview.emailReady} onClick={() => void send()}>
                {busy === 'send' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t('send', { count: preview.sending })}
              </Button>
            </>
          ) : (
            <Button disabled={busy === 'check' || !subject.trim() || (html !== null ? !html.trim() : !body.trim())} onClick={() => void check()}>
              {busy === 'check' && <Loader2 className="size-4 animate-spin" />} {t('preview')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
