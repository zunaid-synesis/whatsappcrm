'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, ExternalLink, Loader2, Mail, Send, Trash2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCan } from '@/hooks/use-can';
import { getDateLocale } from '@/i18n/date-locale';
import { emailApi, loadEmailSetup } from '@/components/email/use-email';
import { SettingsPanelHead } from './settings-panel-head';

interface Config {
  configured: boolean;
  from_email?: string;
  from_name?: string | null;
  reply_to?: string | null;
  signature?: string | null;
  key_hint?: string;
  inbound_url?: string;
  last_inbound_at?: string | null;
}

const EMPTY = { api_key: '', from_email: '', from_name: '', reply_to: '', signature: '' };

/** Settings → Email: SendGrid key, sender, signature, and receiving replies. */
export function EmailSettings() {
  const t = useTranslations('EmailSettings');
  const locale = useLocale();
  const canEdit = useCan('edit-settings');
  const [config, setConfig] = useState<Config | null>(null);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);

  const apply = (c: Config) => {
    setConfig(c);
    setF({ api_key: '', from_email: c.from_email ?? '', from_name: c.from_name ?? '', reply_to: c.reply_to ?? '', signature: c.signature ?? '' });
  };

  useEffect(() => {
    emailApi<Config>('/api/email/config').then(apply).catch((err: Error) => toast.error(err.message));
  }, []);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run('save', async () => {
      const c = await emailApi<Config>('/api/email/config', { method: 'PUT', body: JSON.stringify(f) });
      apply(c);
      void loadEmailSetup(true);
      toast.success(t('saved'));
    });

  const test = () =>
    run('test', async () => {
      const r = await emailApi<{ sent_to: string }>('/api/email/test', { method: 'POST' });
      toast.success(t('testSent', { to: r.sent_to }));
    });

  const remove = () =>
    run('remove', async () => {
      if (!window.confirm(t('removeConfirm'))) return;
      apply(await emailApi<Config>('/api/email/config', { method: 'DELETE' }));
      void loadEmailSetup(true);
      toast.success(t('removed'));
    });

  const copy = (value: string) => {
    void navigator.clipboard.writeText(value).then(() => toast.success(t('copied')));
  };

  if (!config) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const disabled = !canEdit || !!busy;

  return (
    <div className="space-y-6">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Mail className="size-4" /> {t('sendgridTitle')}
            {config.configured && (
              <span className="flex items-center gap-1 text-xs font-normal text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5" /> {t('connected')}
              </span>
            )}
          </CardTitle>
          <CardDescription>{t('sendgridDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="sg-key">{t('apiKey')}</Label>
            <Input
              id="sg-key"
              type="password"
              autoComplete="off"
              value={f.api_key}
              onChange={set('api_key')}
              disabled={disabled}
              placeholder={config.key_hint ? t('apiKeySaved', { hint: config.key_hint }) : 'SG.xxxxxxxx.xxxxxxxx'}
            />
            <p className="text-xs text-muted-foreground">
              {t('apiKeyHint')}{' '}
              <a href="https://app.sendgrid.com/settings/api_keys" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                {t('openSendgrid')} <ExternalLink className="size-3" />
              </a>
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="sg-from">{t('fromEmail')}</Label>
              <Input id="sg-from" type="email" value={f.from_email} onChange={set('from_email')} disabled={disabled} placeholder="hello@yourcompany.com" />
              <p className="text-xs text-muted-foreground">{t('fromEmailHint')}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sg-name">{t('fromName')}</Label>
              <Input id="sg-name" value={f.from_name} onChange={set('from_name')} disabled={disabled} maxLength={120} />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sg-sig">{t('signature')}</Label>
            <Textarea id="sg-sig" rows={3} value={f.signature} onChange={set('signature')} disabled={disabled} maxLength={2000} />
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void save()} disabled={!!busy}>
                {busy === 'save' && <Loader2 className="size-4 animate-spin" />} {t('save')}
              </Button>
              {config.configured && (
                <>
                  <Button variant="outline" onClick={() => void test()} disabled={!!busy}>
                    {busy === 'test' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t('sendTest')}
                  </Button>
                  <Button variant="ghost" onClick={() => void remove()} disabled={!!busy}>
                    <Trash2 className="size-4" /> {t('remove')}
                  </Button>
                </>
              )}
            </div>
          )}
          {!canEdit && <p className="text-xs text-muted-foreground">{t('adminOnly')}</p>}
        </CardContent>
      </Card>

      {config.configured && canEdit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('receiveTitle')}</CardTitle>
            <CardDescription>{t('receiveDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>{t('receiveStep1')}</li>
              <li>
                {t('receiveStep2')}
                {config.inbound_url && (
                  <div className="mt-1 flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs">{config.inbound_url}</code>
                    <Button variant="outline" size="icon-sm" onClick={() => copy(config.inbound_url!)} aria-label={t('copy')}>
                      <Copy className="size-4" />
                    </Button>
                  </div>
                )}
              </li>
              <li>{t('receiveStep3')}</li>
            </ol>
            <div className="space-y-1">
              <Label htmlFor="sg-reply">{t('replyTo')}</Label>
              <div className="flex gap-2">
                <Input id="sg-reply" type="email" value={f.reply_to} onChange={set('reply_to')} disabled={disabled} placeholder="reply@parse.yourcompany.com" />
                <Button variant="outline" onClick={() => void save()} disabled={!!busy}>
                  {t('save')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('replyToHint')}</p>
            </div>
            <p className="text-xs text-muted-foreground">
              {config.last_inbound_at
                ? t('lastInbound', { when: formatDistanceToNow(new Date(config.last_inbound_at), { addSuffix: true, locale: getDateLocale(locale) }) })
                : t('noInboundYet')}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
