'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Loader2, Pencil, PhoneCall, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { refreshCalling } from '@/hooks/use-calling';
import { getDateLocale } from '@/i18n/date-locale';
import type { ConnectionStatus } from '@/lib/phone-connections/core';
import { cn } from '@/lib/utils';

async function call<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(url, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error ?? res.statusText);
  return j as T;
}

/** The form for one person's connection. Saved keys are never shown, only replaced or removed. */
function ConnectionForm({ status, endpoint, onSaved, readOnly }: { status: ConnectionStatus; endpoint: string; onSaved: (s: ConnectionStatus) => void; readOnly?: boolean }) {
  const t = useTranslations('Softphone');
  const [provider, setProvider] = useState(status.provider ?? '');
  const [userId, setUserId] = useState(status.external_user_id ?? '');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [enabled, setEnabled] = useState(status.enabled || !status.updated_at);
  const [busy, setBusy] = useState<string | null>(null);

  const dirty =
    provider !== (status.provider ?? '') || userId !== (status.external_user_id ?? '') || !!apiKey || !!apiSecret || enabled !== (status.enabled || !status.updated_at);

  const run = async (key: string, method: string, body?: unknown) => {
    setBusy(key);
    try {
      const j = await call<{ connection: ConnectionStatus }>(endpoint, method, body);
      setApiKey('');
      setApiSecret('');
      if (method === 'DELETE') {
        setProvider('');
        setUserId('');
        setEnabled(true);
      }
      onSaved(j.connection);
      refreshCalling();
      toast.success(method === 'DELETE' ? t('removed') : t('saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void run('save', 'PUT', { provider, external_user_id: userId, api_key: apiKey || undefined, api_secret: apiSecret || undefined, enabled });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="sp-provider">{t('provider')}</Label>
          <Input id="sp-provider" value={provider} disabled={readOnly} maxLength={40} placeholder={t('providerPlaceholder')} onChange={(e) => setProvider(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="sp-user">{t('userId')}</Label>
          <Input id="sp-user" value={userId} disabled={readOnly} maxLength={128} placeholder="201" onChange={(e) => setUserId(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="sp-key">{t('apiKey')}</Label>
          <Input
            id="sp-key"
            type="password"
            autoComplete="off"
            value={apiKey}
            disabled={readOnly}
            placeholder={status.key_hint ? t('savedKey', { hint: status.key_hint }) : t('apiKeyPlaceholder')}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="sp-secret">{t('apiSecret')}</Label>
          <Input
            id="sp-secret"
            type="password"
            autoComplete="off"
            value={apiSecret}
            disabled={readOnly}
            placeholder={status.has_secret ? t('savedSecret') : t('optional')}
            onChange={(e) => setApiSecret(e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('keyNote')}</p>
      {!readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={enabled} onCheckedChange={setEnabled} /> {t('enabled')}
          </label>
          <div className="flex flex-wrap gap-2">
            {status.updated_at && (
              <>
                {status.key_hint && (
                  <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => void run('key', 'PUT', { api_key: null, api_secret: null })}>
                    {t('removeKey')}
                  </Button>
                )}
                <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => void run('del', 'DELETE')}>
                  <Trash2 className="size-4" /> {t('remove')}
                </Button>
              </>
            )}
            <Button type="submit" size="sm" disabled={!dirty || busy !== null}>
              {busy === 'save' && <Loader2 className="size-4 animate-spin" />} {t('save')}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

function StatusBadge({ s }: { s: ConnectionStatus }) {
  const t = useTranslations('Softphone');
  const label = s.connected ? t('connected') : s.updated_at && !s.enabled ? t('paused') : t('notSetUp');
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium', s.connected ? 'bg-status-good/12 text-status-good' : 'bg-muted text-muted-foreground')}>
      {s.connected && <Check className="size-3" />} {label}
    </span>
  );
}

/** Settings → Calling: your own softphone connection. */
export function MySoftphoneCard() {
  const t = useTranslations('Softphone');
  const [data, setData] = useState<{ connection: ConnectionStatus; canEdit: boolean; canManageOthers: boolean } | null>(null);

  useEffect(() => {
    call<{ connection: ConnectionStatus; canEdit: boolean; canManageOthers: boolean }>('/api/phone/connection')
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PhoneCall className="size-4" /> {t('myTitle')} {data && <StatusBadge s={data.connection} />}
        </CardTitle>
        <CardDescription>{data && !data.canEdit ? t('myDescLocked') : t('myDesc')}</CardDescription>
      </CardHeader>
      <CardContent>
        {!data ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : (
          <ConnectionForm
            key={data.connection.updated_at ?? 'new'}
            status={data.connection}
            endpoint="/api/phone/connection"
            readOnly={!data.canEdit}
            onSaved={(connection) => setData({ ...data, connection })}
          />
        )}
      </CardContent>
    </Card>
  );
}

type Member = ConnectionStatus & { full_name: string | null; role: string };

/** Settings → Calling: everyone's connection, for people with phone.manage_others. */
export function TeamSoftphonesCard() {
  const t = useTranslations('Softphone');
  const dateLocale = getDateLocale(useLocale());
  const { accountId } = useAuth();
  const [data, setData] = useState<{ members: Member[]; selfSetup: boolean } | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(() => {
    call<{ members: Member[]; selfSetup: boolean }>('/api/phone/connections')
      .then((d) => {
        setData(d);
        setAllowed(true);
      })
      .catch(() => setAllowed(false));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (allowed === false) return null;
  const eventsUrl = typeof window !== 'undefined' && accountId ? `${window.location.origin}/api/phone/events?account=${accountId}` : '';

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('teamTitle')}</CardTitle>
        <CardDescription>{t('teamDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!data ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <label className="flex items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-medium">{t('selfSetup')}</span>
                <span className="block text-xs text-muted-foreground">{t('selfSetupHint')}</span>
              </span>
              <Switch
                checked={data.selfSetup}
                onCheckedChange={(v) =>
                  call('/api/phone/connections', 'PATCH', { self_setup: v })
                    .then(() => setData({ ...data, selfSetup: v }))
                    .catch((err: Error) => toast.error(err.message))
                }
              />
            </label>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 font-medium">{t('person')}</th>
                    <th className="py-1 font-medium">{t('status')}</th>
                    <th className="py-1 font-medium">{t('userId')}</th>
                    <th className="py-1 font-medium">{t('apiKey')}</th>
                    <th className="py-1 font-medium">{t('lastEvent')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.members.map((m) => (
                    <tr key={m.user_id} className="border-t border-border">
                      <td className="max-w-40 truncate py-2">{m.full_name || t('teammate')}</td>
                      <td className="py-2"><StatusBadge s={m} /></td>
                      <td className="py-2 font-mono text-xs">{m.external_user_id ?? '—'}</td>
                      <td className="py-2 font-mono text-xs">{m.key_hint ?? '—'}</td>
                      <td className="py-2 text-xs text-muted-foreground">{m.last_event_at ? formatDistanceToNow(new Date(m.last_event_at), { addSuffix: true, locale: dateLocale }) : '—'}</td>
                      <td className="py-2 text-right">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(m)} aria-label={t('editFor', { name: m.full_name || t('teammate') })}>
                          <Pencil className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {eventsUrl && (
              <div className="space-y-1 border-t border-border pt-3">
                <Label className="text-xs">{t('eventsUrl')}</Label>
                <div className="flex gap-2">
                  <Input readOnly value={eventsUrl} className="h-8 font-mono text-xs" />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(eventsUrl);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t('eventsHint')}</p>
              </div>
            )}
          </>
        )}
      </CardContent>
      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('editFor', { name: editing?.full_name || t('teammate') })}</DialogTitle>
            <DialogDescription>{t('editDesc')}</DialogDescription>
          </DialogHeader>
          {editing && (
            <ConnectionForm
              status={editing}
              endpoint={`/api/phone/connections/${editing.user_id}`}
              onSaved={() => {
                setEditing(null);
                load();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
