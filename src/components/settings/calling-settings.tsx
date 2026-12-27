'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Check, Copy, KeyRound, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/hooks/use-auth';
import { refreshCalling } from '@/hooks/use-calling';
import { canEditSettings, hasMinRole } from '@/lib/auth/roles';
import { CallOutcomesSettings } from './call-outcomes-settings';
import {
  buildCallLink,
  CALL_PROVIDERS,
  DEFAULT_CALLING,
  NUMBER_FORMATS,
  type CallingSettings,
} from '@/lib/calling/calling';
import { SettingsPanelHead } from './settings-panel-head';

const SAMPLE = '8801712345678';
const SELECT =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60';

/** Settings → Calling: softphone link (admin), phone-system integration
 *  (admin) and each agent's own extension. */
export function CallingSettingsPanel() {
  const t = useTranslations('CallingSettings');
  const { accountRole } = useAuth();
  const isAdmin = !!accountRole && canEditSettings(accountRole);
  const isAgent = !!accountRole && hasMinRole(accountRole, 'agent');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<CallingSettings>(DEFAULT_CALLING);
  const [draft, setDraft] = useState<CallingSettings>(DEFAULT_CALLING);
  const [url, setUrl] = useState('');
  const [savedUrl, setSavedUrl] = useState('');
  const [hasSecret, setHasSecret] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [extension, setExtension] = useState('');
  const [savedExtension, setSavedExtension] = useState('');

  useEffect(() => {
    let alive = true;
    fetch('/api/calling')
      .then((r) => (r.ok ? r.json() : Promise.reject(r)))
      .then((j) => {
        if (!alive) return;
        const c = { ...DEFAULT_CALLING, ...j.calling };
        setSaved(c);
        setDraft(c);
        setUrl(j.integration?.url ?? '');
        setSavedUrl(j.integration?.url ?? '');
        setHasSecret(!!j.integration?.has_secret);
        setExtension(j.extension ?? '');
        setSavedExtension(j.extension ?? '');
      })
      .catch(() => toast.error(t('loadFailed')))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [t]);

  const set = <K extends keyof CallingSettings>(k: K, v: CallingSettings[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || url !== savedUrl;

  const save = async (extra: Record<string, unknown> = {}) => {
    setSaving(true);
    try {
      const res = await fetch('/api/calling', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, integration_url: url, ...extra }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(j.error ?? t('saveFailed'));
        return;
      }
      const c = { ...DEFAULT_CALLING, ...j.calling };
      setSaved(c);
      setDraft(c);
      setUrl(j.integration?.url ?? '');
      setSavedUrl(j.integration?.url ?? '');
      setHasSecret(!!j.integration?.has_secret);
      if (j.secret) setSecret(j.secret);
      refreshCalling();
      toast.success(t('saved'));
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const saveExtension = async () => {
    const res = await fetch('/api/calling/extension', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extension }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(j.error ?? t('saveFailed'));
    setSavedExtension(j.extension ?? '');
    refreshCalling();
    toast.success(t('extensionSaved'));
  };

  if (loading) {
    return (
      <section className="space-y-6">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('loading')}
        </p>
      </section>
    );
  }

  const example = buildCallLink(SAMPLE, { ...draft, enabled: true });

  return (
    <section className="space-y-6">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      {!isAdmin && (
        <Alert>
          <AlertDescription>{t('adminOnly')}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('softphoneTitle')}</CardTitle>
          <CardDescription>{t('softphoneDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label>{t('enable')}</Label>
              <p className="text-xs text-muted-foreground">{t('enableHint')}</p>
            </div>
            <Switch checked={draft.enabled} disabled={!isAdmin} onCheckedChange={(v) => set('enabled', v)} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label>{t('provider')}</Label>
              <select
                className={SELECT}
                value={draft.provider}
                disabled={!isAdmin}
                onChange={(e) => set('provider', e.target.value as CallingSettings['provider'])}
              >
                {CALL_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {t(`providers.${p}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-2">
              <Label>{t('numberFormat')}</Label>
              <select
                className={SELECT}
                value={draft.number_format}
                disabled={!isAdmin}
                onChange={(e) => set('number_format', e.target.value as CallingSettings['number_format'])}
              >
                {NUMBER_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {t(`formats.${f}`)}
                  </option>
                ))}
              </select>
            </div>
            {draft.number_format === 'prefix' && (
              <div className="grid gap-2">
                <Label>{t('prefix')}</Label>
                <Input
                  value={draft.dial_prefix ?? ''}
                  disabled={!isAdmin}
                  inputMode="numeric"
                  placeholder="9"
                  onChange={(e) => set('dial_prefix', e.target.value || null)}
                />
              </div>
            )}
            {draft.provider === 'sip' && (
              <div className="grid gap-2">
                <Label>{t('sipDomain')}</Label>
                <Input
                  value={draft.sip_domain ?? ''}
                  disabled={!isAdmin}
                  placeholder="pbx.example.com"
                  onChange={(e) => set('sip_domain', e.target.value || null)}
                />
              </div>
            )}
            {draft.provider === 'custom' && (
              <div className="grid gap-2 sm:col-span-2">
                <Label>{t('customTemplate')}</Label>
                <Input
                  value={draft.custom_template ?? ''}
                  disabled={!isAdmin}
                  placeholder="microsip:{number}"
                  className="font-mono"
                  onChange={(e) => set('custom_template', e.target.value || null)}
                />
                <p className="text-xs text-muted-foreground">{t('customHint', { placeholder: '{number}', example: 'myphone://dial?n={number}' })}</p>
              </div>
            )}
          </div>

          <p className="text-xs text-muted-foreground">{t(`providerHints.${draft.provider}`)}</p>
          <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
            <span className="text-muted-foreground">{t('example')} </span>
            <code className="break-all font-mono text-foreground">{example ?? '—'}</code>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label>{t('logCalls')}</Label>
              <p className="text-xs text-muted-foreground">{t('logCallsHint')}</p>
            </div>
            <Switch checked={draft.log_calls} disabled={!isAdmin} onCheckedChange={(v) => set('log_calls', v)} />
          </div>
        </CardContent>
      </Card>

      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>{t('integrationTitle')}</CardTitle>
            <CardDescription>{t('integrationDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <Label>{t('integrationEnable')}</Label>
              <Switch
                checked={draft.integration_enabled}
                onCheckedChange={(v) => set('integration_enabled', v)}
              />
            </div>
            <div className="grid gap-2">
              <Label>{t('integrationUrl')}</Label>
              <Input
                value={url}
                placeholder="https://pbx.example.com/wacrm/call"
                className="font-mono"
                onChange={(e) => setUrl(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t('integrationUrlHint')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving || !url}
                onClick={() => {
                  if (hasSecret && !window.confirm(t('rotateConfirm'))) return;
                  void save({ rotate_secret: true });
                }}
              >
                <KeyRound className="mr-2 h-4 w-4" />
                {hasSecret ? t('rotateSecret') : t('generateSecret')}
              </Button>
              {hasSecret && !secret && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Check className="h-3.5 w-3.5" /> {t('secretSet')}
                </span>
              )}
            </div>
            {secret && (
              <Alert>
                <AlertDescription className="space-y-2">
                  <p>{t('secretOnce')}</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 break-all rounded bg-muted px-2 py-1 font-mono text-xs">{secret}</code>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t('copySecret')}
                      onClick={() => void navigator.clipboard.writeText(secret).then(() => toast.success(t('copied')))}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer text-foreground">{t('payloadTitle')}</summary>
              <p className="mt-2">{t('payloadDesc')}</p>
              <pre className="mt-2 overflow-x-auto rounded bg-muted p-3 font-mono">{`POST <your URL>
Content-Type: application/json
X-Wacrm-Event: call.requested
X-Wacrm-Signature: t=<unix time>,v1=<HMAC-SHA256 hex of "<t>.<body>">

{
  "event": "call.requested",
  "requested_at": "2026-12-24T10:00:00.000Z",
  "number": "+8801712345678",
  "contact": { "id": "…", "name": "Rahim" },
  "agent": { "id": "…", "name": "Ann", "email": "…", "extension": "201" },
  "conversation_id": "…"
}`}</pre>
            </details>
          </CardContent>
        </Card>
      )}

      {isAdmin && (
        <div className="sticky bottom-0 z-10 -mx-1 flex justify-end gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
          <Button
            type="button"
            variant="outline"
            disabled={!dirty || saving}
            onClick={() => {
              setDraft(saved);
              setUrl(savedUrl);
            }}
          >
            {t('discard')}
          </Button>
          <Button type="button" disabled={!dirty || saving} onClick={() => void save()}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
        </div>
      )}

      {isAgent && (
        <Card>
          <CardHeader>
            <CardTitle>{t('extensionTitle')}</CardTitle>
            <CardDescription>{t('extensionDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="grid flex-1 gap-2">
              <Label>{t('extensionLabel')}</Label>
              <Input value={extension} placeholder="201" onChange={(e) => setExtension(e.target.value)} />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={extension === savedExtension}
              onClick={() => void saveExtension()}
            >
              {t('extensionSave')}
            </Button>
          </CardContent>
        </Card>
      )}

      <CallOutcomesSettings canEdit={isAdmin} />
    </section>
  );
}
