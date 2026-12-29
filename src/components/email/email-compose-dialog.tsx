'use client';

import { useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EMAIL_SENT_EVENT, emailApi, type EmailRow } from './use-email';
import { TemplatePicker, type PickedTemplate } from '@/components/email-templates/template-picker';
import { HtmlFrame } from '@/components/email-templates/html-frame';

export interface ComposeTarget {
  contactId: string;
  email: string;
  name?: string | null;
  leadId?: string | null;
  subject?: string;
  replyToId?: string | null;
}

/** Write and send one email to a contact. */
export function EmailComposeDialog({ target, onClose, onSent }: { target: ComposeTarget | null; onClose: () => void; onSent?: (e: EmailRow) => void }) {
  const t = useTranslations('Email.compose');
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {target && <ComposeForm key={`${target.contactId}-${target.replyToId ?? ''}`} target={target} onClose={onClose} onSent={onSent} t={t} />}
      </DialogContent>
    </Dialog>
  );
}

function ComposeForm({
  target,
  onClose,
  onSent,
  t,
}: {
  target: ComposeTarget;
  onClose: () => void;
  onSent?: (e: EmailRow) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  const [subject, setSubject] = useState(target.subject ?? '');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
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

  const send = async () => {
    setSending(true);
    try {
      const { email } = await emailApi<{ email: EmailRow }>('/api/email/send', {
        method: 'POST',
        body: JSON.stringify({ contact_id: target.contactId, lead_id: target.leadId ?? null, subject, text: html ? '' : text, html, reply_to_id: target.replyToId ?? null }),
      });
      toast.success(t('sent', { to: target.email }));
      window.dispatchEvent(new CustomEvent(EMAIL_SENT_EVENT, { detail: { contactId: target.contactId } }));
      onSent?.(email);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('title')}</DialogTitle>
        <DialogDescription>{t('to', { to: target.name ? `${target.name} <${target.email}>` : target.email })}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <TemplatePicker value={tpl?.id ?? null} onPick={pickTemplate} />
        <div className="space-y-1">
          <Label htmlFor="email-subject">{t('subject')}</Label>
          <Input id="email-subject" value={subject} maxLength={500} onChange={(e) => setSubject(e.target.value)} autoFocus={!target.subject} />
        </div>
        {html !== null ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <Label>{t('message')}</Label>
              <div className="flex gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => setEditHtml((v) => !v)}>
                  {editHtml ? tt('showPreview') : tt('editHtml')}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => pickTemplate(null)}>
                  {tt('plainInstead')}
                </Button>
              </div>
            </div>
            {editHtml ? (
              <Textarea value={html} rows={12} spellCheck={false} className="font-mono text-xs" maxLength={500000} onChange={(e) => setHtml(e.target.value)} />
            ) : (
              <div className="max-h-96 overflow-y-auto rounded-md border border-border">
                <HtmlFrame html={html} title={tt('view_preview')} />
              </div>
            )}
            <p className="text-xs text-muted-foreground">{tt('composeHint')}</p>
          </div>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="email-body">{t('message')}</Label>
            <Textarea id="email-body" value={text} rows={9} maxLength={50000} onChange={(e) => setText(e.target.value)} autoFocus={!!target.subject} />
            <p className="text-xs text-muted-foreground">{t.raw('placeholdersHint') as string}</p>
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={sending}>
          {t('cancel')}
        </Button>
        <Button onClick={() => void send()} disabled={sending || !subject.trim() || (html !== null ? !html.trim() : !text.trim())}>
          {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t('send')}
        </Button>
      </DialogFooter>
    </>
  );
}
