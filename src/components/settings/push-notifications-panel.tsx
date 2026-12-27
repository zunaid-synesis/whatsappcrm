'use client';

import { useCallback, useEffect, useState } from 'react';
import { BellRing, CircleAlert, Loader2, Monitor, Send, Share, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  PushSetupError,
  disablePush,
  enablePush,
  endpointFingerprint,
  getCurrentSubscription,
  getPushSupport,
  type PushSupport,
} from '@/lib/push/client';
import { DEFAULT_PUSH_PREFS, type PushPrefs } from '@/lib/push/prefs';
import { SettingsPanelHead } from './settings-panel-head';
import { BrowserNotificationsCard } from './browser-notifications-card';

interface Device {
  id: string;
  label: string | null;
  created_at: string;
  last_used_at: string | null;
  fingerprint: string;
}

const SELECT =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60';

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {desc ? <p className="text-xs text-muted-foreground">{desc}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** Settings → Notifications: push to this PC or phone, my devices, and my choices. */
export function PushNotificationsPanel() {
  const t = useTranslations('PushSettings');
  const [support, setSupport] = useState<PushSupport>('unsupported');
  const [thisDevice, setThisDevice] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [prefs, setPrefs] = useState<PushPrefs>(DEFAULT_PUSH_PREFS);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'enable' | 'disable' | 'test' | 'prefs' | null>(null);

  const load = useCallback(async () => {
    const [devRes, prefRes, sub] = await Promise.all([
      fetch('/api/push/devices'),
      fetch('/api/push/prefs'),
      getCurrentSubscription().catch(() => null),
    ]);
    if (devRes.ok) setDevices(((await devRes.json()) as { devices: Device[] }).devices);
    if (prefRes.ok) setPrefs(((await prefRes.json()) as { prefs: PushPrefs }).prefs);
    setThisDevice(sub ? await endpointFingerprint(sub.endpoint) : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    // Browser-only facts: read once after mount.
    setSupport(getPushSupport());
    void load();
  }, [load]);

  const enabledHere = !!thisDevice && devices.some((d) => d.fingerprint === thisDevice);

  const onToggle = async (next: boolean) => {
    setBusy(next ? 'enable' : 'disable');
    try {
      if (next) {
        await enablePush();
        toast.success(t('enabledToast'));
      } else {
        await disablePush();
        toast.success(t('disabledToast'));
      }
      await load();
    } catch (err) {
      const code = err instanceof PushSetupError ? err.code : 'server';
      if (code === 'denied') toast.error(t('deniedToast'), { description: t('deniedHint') });
      else if (code === 'not-configured') toast.error(t('notConfigured'));
      else if (code === 'unsupported') toast.error(t('unsupported'));
      else toast.error(t('failedToast'), { description: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const sendTest = async () => {
    setBusy('test');
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as { error?: string; sent?: number; devices?: number };
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      toast.success(t('testSent', { sent: body.sent ?? 0, devices: body.devices ?? 0 }));
      await load();
    } catch (err) {
      toast.error(t('testFailed'), { description: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const removeDevice = async (id: string) => {
    const res = await fetch(`/api/push/devices?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) {
      toast.error(t('removeFailed'));
      return;
    }
    toast.success(t('removed'));
    await load();
  };

  const savePrefs = async (next: PushPrefs) => {
    const previous = prefs;
    setPrefs(next);
    setBusy('prefs');
    try {
      const res = await fetch('/api/push/prefs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs: next }),
      });
      if (!res.ok) throw new Error();
      setPrefs(((await res.json()) as { prefs: PushPrefs }).prefs);
    } catch {
      setPrefs(previous);
      toast.error(t('prefsFailed'));
    } finally {
      setBusy(null);
    }
  };

  const setQuiet = (patch: Partial<PushPrefs['quiet']>) => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    void savePrefs({ ...prefs, quiet: { ...prefs.quiet, tz, ...patch } });
  };

  const setDigest = (patch: Partial<PushPrefs['digest']>) => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    void savePrefs({ ...prefs, digest: { ...prefs.digest, tz, ...patch } });
  };

  const dateFmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : t('never'));

  return (
    <section>
      <SettingsPanelHead title={t('title')} description={t('description')} />

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t('loading')}
        </p>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-foreground">
                <BellRing className="size-4 text-muted-foreground" />
                {t('deviceTitle')}
              </CardTitle>
              <CardDescription>{t('deviceDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {support === 'ios-needs-install' ? (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-300">
                  <Share className="mt-0.5 size-4 shrink-0" />
                  <span>{t('iosHint')}</span>
                </div>
              ) : support === 'unsupported' ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CircleAlert className="size-4 shrink-0" />
                  {t('unsupported')}
                </p>
              ) : (
                <>
                  <Row label={t('toggleLabel')} desc={enabledHere ? t('onHere') : t('offHere')}>
                    {(busy === 'enable' || busy === 'disable') && (
                      <Loader2 className="size-4 animate-spin text-muted-foreground" />
                    )}
                    <Switch
                      checked={enabledHere}
                      onCheckedChange={(next) => void onToggle(next)}
                      disabled={busy === 'enable' || busy === 'disable'}
                      aria-label={t('toggleLabel')}
                    />
                  </Row>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void sendTest()}
                    disabled={!devices.length || busy === 'test'}
                  >
                    {busy === 'test' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    {t('testButton')}
                  </Button>
                </>
              )}

              <div>
                <p className="mb-2 text-sm font-medium text-foreground">{t('devicesTitle')}</p>
                {devices.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t('noDevices')}</p>
                ) : (
                  <ul className="divide-y divide-border rounded-md border border-border">
                    {devices.map((d) => {
                      const mobile = /Android|iPhone/.test(d.label ?? '');
                      const Icon = mobile ? Smartphone : Monitor;
                      return (
                        <li key={d.id} className="flex items-center gap-3 p-3">
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm text-foreground">
                              {d.label ?? t('unknownDevice')}
                              {d.fingerprint === thisDevice ? (
                                <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                                  {t('thisDevice')}
                                </span>
                              ) : null}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {t('lastUsed', { when: dateFmt(d.last_used_at) })}
                            </p>
                          </div>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t('remove')}
                            onClick={() => void removeDevice(d.id)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">{t('prefsTitle')}</CardTitle>
              <CardDescription>{t('prefsDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Row label={t('channelWhatsapp')}>
                <Switch
                  checked={prefs.channels.whatsapp}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, channels: { ...prefs.channels, whatsapp: v } })}
                  aria-label={t('channelWhatsapp')}
                />
              </Row>
              <Row label={t('channelMessenger')}>
                <Switch
                  checked={prefs.channels.messenger}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, channels: { ...prefs.channels, messenger: v } })}
                  aria-label={t('channelMessenger')}
                />
              </Row>
              <div className="rounded-md border border-border p-3">
                <label className="mb-1.5 block text-sm font-medium text-foreground" htmlFor="push-scope">
                  {t('scopeLabel')}
                </label>
                <select
                  id="push-scope"
                  className={SELECT}
                  value={prefs.scope}
                  onChange={(e) => void savePrefs({ ...prefs, scope: e.target.value === 'mine' ? 'mine' : 'all' })}
                >
                  <option value="all">{t('scopeAll')}</option>
                  <option value="mine">{t('scopeMine')}</option>
                </select>
              </div>
              <Row label={t('hidePreview')} desc={t('hidePreviewDesc')}>
                <Switch
                  checked={prefs.hidePreview}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, hidePreview: v })}
                  aria-label={t('hidePreview')}
                />
              </Row>
              <Row label={t('skipWhenAi')} desc={t('skipWhenAiDesc')}>
                <Switch
                  checked={prefs.skipWhenAi}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, skipWhenAi: v })}
                  aria-label={t('skipWhenAi')}
                />
              </Row>
              <Row label={t('meetings')} desc={t('meetingsDesc')}>
                <Switch
                  checked={prefs.meetings}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, meetings: v })}
                  aria-label={t('meetings')}
                />
              </Row>
              <Row label={t('leads')} desc={t('leadsDesc')}>
                <Switch
                  checked={prefs.leads}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, leads: v })}
                  aria-label={t('leads')}
                />
              </Row>
              <Row label={t('followUps')} desc={t('followUpsDesc')}>
                <Switch
                  checked={prefs.followUps}
                  onCheckedChange={(v) => void savePrefs({ ...prefs, followUps: v })}
                  aria-label={t('followUps')}
                />
              </Row>
              <div className="space-y-3 rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{t('digestLabel')}</p>
                    <p className="text-xs text-muted-foreground">{t('digestDesc', { tz: prefs.digest.tz })}</p>
                  </div>
                  <Switch
                    checked={prefs.digest.enabled}
                    onCheckedChange={(v) => setDigest({ enabled: v })}
                    aria-label={t('digestLabel')}
                  />
                </div>
                {prefs.digest.enabled && (
                  <label className="block max-w-[10rem] text-xs text-muted-foreground">
                    {t('digestTime')}
                    <Input
                      type="time"
                      className="mt-1"
                      value={prefs.digest.time}
                      onChange={(e) => e.target.value && setDigest({ time: e.target.value })}
                    />
                  </label>
                )}
              </div>
              <div className="space-y-3 rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{t('quietLabel')}</p>
                    <p className="text-xs text-muted-foreground">
                      {t('quietDesc', { tz: prefs.quiet.tz })}
                    </p>
                  </div>
                  <Switch
                    checked={prefs.quiet.enabled}
                    onCheckedChange={(v) => setQuiet({ enabled: v })}
                    aria-label={t('quietLabel')}
                  />
                </div>
                {prefs.quiet.enabled && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs text-muted-foreground">
                      {t('quietFrom')}
                      <Input
                        type="time"
                        className="mt-1"
                        value={prefs.quiet.start}
                        onChange={(e) => e.target.value && setQuiet({ start: e.target.value })}
                      />
                    </label>
                    <label className="text-xs text-muted-foreground">
                      {t('quietTo')}
                      <Input
                        type="time"
                        className="mt-1"
                        value={prefs.quiet.end}
                        onChange={(e) => e.target.value && setQuiet({ end: e.target.value })}
                      />
                    </label>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <BrowserNotificationsCard />
        </div>
      )}
    </section>
  );
}
