'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { TemplatePicker, type PickedTemplate } from '@/components/email-templates/template-picker';
import { HtmlFrame } from '@/components/email-templates/html-frame';

export interface ComposedEmail {
  subject: string;
  body: string;
  /** A designed email (template); null for plain text. */
  html: string | null;
  templateId: string | null;
}

export const EMPTY_EMAIL: ComposedEmail = { subject: '', body: '', html: null, templateId: null };
const FIELDS = ['contact.first_name|there', 'contact.name', 'contact.company', 'contact.email'];

/** What the API takes for the message part of a bulk email or automation. */
export function emailPayload(e: ComposedEmail): Record<string, unknown> {
  return { subject: e.subject, ...(e.html !== null ? { html: e.html, template_id: e.templateId } : { body: e.body }) };
}

export function emailReady(e: ComposedEmail): boolean {
  return !!e.subject.trim() && (e.html !== null ? !!e.html.trim() : !!e.body.trim());
}

/** Write an email: pick a template (designed) or write your own text, with fields to fill in. */
export function EmailComposer({ value, onChange }: { value: ComposedEmail; onChange: (e: ComposedEmail) => void }) {
  const t = useTranslations('BulkEmail');
  const tt = useTranslations('EmailTemplates');
  const [editHtml, setEditHtml] = useState(false);
  const pickTemplate = (p: PickedTemplate | null) => {
    setEditHtml(false);
    const subject = p?.subject && (!value.subject.trim() || window.confirm(tt('replaceSubject'))) ? p.subject : value.subject;
    onChange({ ...value, subject, html: p ? p.html : null, templateId: p?.id ?? null });
  };
  return (
    <div className="space-y-3">
      <TemplatePicker value={value.templateId} onPick={pickTemplate} />
      <Input value={value.subject} maxLength={500} placeholder={t('subject')} aria-label={t('subject')} onChange={(e) => onChange({ ...value, subject: e.target.value })} />
      {value.html !== null ? (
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
            <Textarea value={value.html} rows={12} spellCheck={false} className="font-mono text-xs" maxLength={500000} onChange={(e) => onChange({ ...value, html: e.target.value })} />
          ) : (
            <div className="max-h-96 overflow-y-auto rounded-md border border-border">
              <HtmlFrame html={value.html} title={tt('view_preview')} />
            </div>
          )}
        </div>
      ) : (
        <>
          <Textarea rows={10} value={value.body} maxLength={50000} placeholder={t('bodyPlaceholder')} aria-label={t('body')} onChange={(e) => onChange({ ...value, body: e.target.value })} />
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {t('insert')}
            {FIELDS.map((f) => (
              <button key={f} type="button" className="rounded bg-muted px-1.5 py-0.5 font-mono hover:bg-muted/70" onClick={() => onChange({ ...value, body: `${value.body}{{${f}}}` })}>
                {`{{${f}}}`}
              </button>
            ))}
          </div>
        </>
      )}
      <p className="text-xs text-muted-foreground">{t('composeHint')}</p>
    </div>
  );
}
