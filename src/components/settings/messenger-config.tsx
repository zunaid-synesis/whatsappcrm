'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Check, Copy, Loader2, MessageCircle, Unplug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { SettingsPanelHead } from './settings-panel-head';

interface MessengerState {
  connected: boolean;
  page_id: string | null;
  page_name: string | null;
  connected_at: string | null;
  verify_token: string | null;
  webhook_url: string;
}

function CopyField({ label, value }: { label: string; value: string }) {
  const t = useTranslations('MessengerSettings');
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={t('copy')}
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
      </div>
    </div>
  );
}

export function MessengerConfig() {
  const t = useTranslations('MessengerSettings');
  const [state, setState] = useState<MessengerState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/messenger/config');
      const data = await res.json();
      if (!res.ok) {
        setLoadError(res.status === 403 ? t('adminOnly') : data.error || t('loadFailed'));
        return;
      }
      setState(data);
      setLoadError(null);
    } catch {
      setLoadError(t('loadFailed'));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const connect = async () => {
    if (!token.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/messenger/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_access_token: token.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || t('connectFailed'));
        return;
      }
      setState(data);
      setToken('');
      toast.success(t('connected', { page: data.page_name || data.page_id }));
    } catch {
      toast.error(t('connectFailed'));
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm(t('disconnectConfirm'))) return;
    setDisconnecting(true);
    try {
      const res = await fetch('/api/messenger/config', { method: 'DELETE' });
      if (!res.ok) {
        toast.error(t('disconnectFailed'));
        return;
      }
      toast.success(t('disconnected'));
      await load();
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="space-y-6">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      {loadError ? (
        <Alert variant="destructive">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      ) : !state ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('loading')}
        </div>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MessageCircle className="size-4" />
                {state.connected ? t('statusConnected') : t('statusNotConnected')}
              </CardTitle>
              <CardDescription>
                {state.connected
                  ? t('connectedTo', { page: state.page_name || state.page_id || '' })
                  : t('notConnectedDesc')}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="messenger-token">
                  {state.connected ? t('replaceToken') : t('pageToken')}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="messenger-token"
                    type="password"
                    autoComplete="off"
                    placeholder="EAA..."
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                  <Button type="button" onClick={connect} disabled={saving || !token.trim()}>
                    {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                    {state.connected ? t('update') : t('connect')}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('pageTokenHint')}</p>
              </div>

              {state.connected ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={disconnect}
                  disabled={disconnecting}
                >
                  <Unplug className="size-4" />
                  {t('disconnect')}
                </Button>
              ) : null}
            </CardContent>
          </Card>

          {state.connected && state.verify_token ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t('webhookTitle')}</CardTitle>
                <CardDescription>{t('webhookDesc')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <CopyField label={t('callbackUrl')} value={state.webhook_url} />
                <CopyField label={t('verifyToken')} value={state.verify_token} />
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('stepsTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
                <li>{t('step1')}</li>
                <li>{t('step2')}</li>
                <li>{t('step3')}</li>
                <li>{t('step4')}</li>
                <li>{t('step5')}</li>
              </ol>
              <p className="mt-4 text-xs text-muted-foreground">{t('phaseNote')}</p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
