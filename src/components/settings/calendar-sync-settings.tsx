'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Copy, Link2, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import { SettingsPanelHead } from './settings-panel-head';

interface Connection {
  id: string;
  provider: 'google' | 'microsoft' | 'calendly' | 'ical';
  label: string | null;
  external_account: string | null;
  check_busy: boolean;
  write_events: boolean;
  status: 'active' | 'error';
  last_error: string | null;
  last_synced_at: string | null;
}

interface Feed {
  url: string;
  webcal: string;
}

async function json<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

/** Settings → Calendar sync: subscribe link, Google, Outlook, iCal links, Calendly. */
export function CalendarSyncSettings() {
  const t = useTranslations('CalendarSync');
  const dateLocale = getDateLocale(useLocale());
  const router = useRouter();
  const params = useSearchParams();
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [available, setAvailable] = useState({ google: false, microsoft: false });
  const [feed, setFeed] = useState<Feed | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [icalUrl, setIcalUrl] = useState('');
  const [icalLabel, setIcalLabel] = useState('');
  const [calendlyToken, setCalendlyToken] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch('/api/calendar/connections')
      .then((r) => json<{ connections: Connection[]; available: { google: boolean; microsoft: boolean } }>(r))
      .then((d) => {
        setConns(d.connections);
        setAvailable(d.available);
      })
      .catch(() => setConns([]));
  }, []);

  useEffect(() => {
    load();
    fetch('/api/calendar/feed')
      .then((r) => json<Feed>(r))
      .then(setFeed)
      .catch(() => undefined);
  }, [load]);

  // Coming back from Google / Microsoft.
  useEffect(() => {
    const connected = params.get('connected');
    const error = params.get('error');
    if (!connected && !error) return;
    if (connected) toast.success(t('connectedToast', { name: connected === 'google' ? 'Google Calendar' : 'Outlook' }));
    if (error) toast.error(t(`oauthError_${['denied', 'state', 'not_configured', 'no_refresh'].includes(error) ? error : 'failed'}`));
    router.replace('/settings?tab=calendars');
  }, [params, router, t]);

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(() => toast.success(t('copied')));
  };

  const rotate = async () => {
    if (!window.confirm(t('rotateConfirm'))) return;
    try {
      setFeed(await json<Feed>(await fetch('/api/calendar/feed', { method: 'POST' })));
      toast.success(t('rotated'));
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      const r = await json<{ failed: number }>(await fetch('/api/calendar/connections/sync', { method: 'POST' }));
      if (r.failed) toast.error(t('syncSomeFailed'));
      else toast.success(t('synced'));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const patch = async (c: Connection, p: Partial<Pick<Connection, 'check_busy' | 'write_events'>>) => {
    setConns((list) => list?.map((x) => (x.id === c.id ? { ...x, ...p } : x)) ?? null);
    try {
      await json(await fetch('/api/calendar/connections', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: c.id, ...p }) }));
    } catch (err) {
      toast.error((err as Error).message);
      load();
    }
  };

  const remove = async (c: Connection) => {
    if (!window.confirm(t('disconnectConfirm', { name: c.label ?? c.provider }))) return;
    try {
      await json(await fetch(`/api/calendar/connections?id=${c.id}`, { method: 'DELETE' }));
      toast.success(t('disconnected'));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const add = async (body: Record<string, string>, key: string, reset: () => void) => {
    setBusy(key);
    try {
      await json(await fetch('/api/calendar/connections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      toast.success(t('added'));
      reset();
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const status = (c: Connection) => (
    <p className={cn('flex items-center gap-1 text-xs', c.status === 'error' ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground')}>
      {c.status === 'error' ? <AlertTriangle className="size-3 shrink-0" /> : <CheckCircle2 className="size-3 shrink-0 text-emerald-600" />}
      <span className="truncate">
        {c.status === 'error'
          ? c.last_error || t('syncError')
          : c.last_synced_at
            ? t('lastSynced', { when: formatDistanceToNow(new Date(c.last_synced_at), { addSuffix: true, locale: dateLocale }) })
            : t('waitingFirstSync')}
      </span>
    </p>
  );

  const oauthCard = (provider: 'google' | 'microsoft') => {
    const c = conns?.find((x) => x.provider === provider);
    const name = provider === 'google' ? 'Google Calendar' : t('outlookName');
    return (
      <Card key={provider}>
        <CardHeader>
          <CardTitle className="text-foreground">{name}</CardTitle>
          <CardDescription>{provider === 'google' ? t('googleDesc') : t('outlookDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {c ? (
            <>
              <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{c.external_account ?? name}</p>
                  {status(c)}
                </div>
                <div className="flex shrink-0 gap-1">
                  {c.status === 'error' && (
                    <a href={`/api/calendar/connect/${provider}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                      {t('reconnect')}
                    </a>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => void remove(c)} aria-label={t('disconnect')}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
              <Toggle label={t('checkBusy')} desc={t('checkBusyDesc')} checked={c.check_busy} onChange={(v) => void patch(c, { check_busy: v })} />
              <Toggle
                label={provider === 'google' ? t('writeGoogle') : t('writeOutlook')}
                desc={provider === 'google' ? t('writeGoogleDesc') : t('writeOutlookDesc')}
                checked={c.write_events}
                onChange={(v) => void patch(c, { write_events: v })}
              />
            </>
          ) : available[provider] ? (
            <a href={`/api/calendar/connect/${provider}`} className={buttonVariants({})}>
              <Link2 className="size-4" /> {t('connect', { name })}
            </a>
          ) : (
            <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">{t('notConfigured')}</p>
          )}
        </CardContent>
      </Card>
    );
  };

  const icals = conns?.filter((c) => c.provider === 'ical') ?? [];
  const calendly = conns?.find((c) => c.provider === 'calendly');

  return (
    <section>
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          conns && conns.length > 0 ? (
            <Button variant="outline" onClick={() => void syncNow()} disabled={syncing}>
              {syncing ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t('syncNow')}
            </Button>
          ) : undefined
        }
      />

      {conns === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('loading')}
        </p>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">{t('feedCard')}</CardTitle>
              <CardDescription>{t('feedCardDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {feed ? (
                <>
                  <div className="flex gap-2">
                    <Input readOnly value={feed.url} aria-label={t('feedCard')} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                    <Button variant="outline" onClick={() => copy(feed.url)} aria-label={t('copy')}>
                      <Copy className="size-4" />
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a href={feed.webcal} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                      {t('openApple')}
                    </a>
                    <a
                      href={`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feed.webcal)}`}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: 'outline', size: 'sm' })}
                    >
                      {t('openGoogle')}
                    </a>
                    <a
                      href={`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(feed.url)}&name=${encodeURIComponent('CRM meetings')}`}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonVariants({ variant: 'outline', size: 'sm' })}
                    >
                      {t('openOutlook')}
                    </a>
                    <Button variant="ghost" size="sm" onClick={() => void rotate()}>
                      {t('rotate')}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('feedHint')}</p>
                </>
              ) : (
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
              )}
            </CardContent>
          </Card>

          {oauthCard('google')}
          {oauthCard('microsoft')}

          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">{t('icalCard')}</CardTitle>
              <CardDescription>{t('icalCardDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {icals.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{c.label}</p>
                    {status(c)}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Switch checked={c.check_busy} onCheckedChange={(v) => void patch(c, { check_busy: v })} aria-label={t('checkBusy')} />
                    <Button variant="ghost" size="sm" onClick={() => void remove(c)} aria-label={t('disconnect')}>
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
              <form
                className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_160px_auto]"
                onSubmit={(e) => {
                  e.preventDefault();
                  void add({ provider: 'ical', url: icalUrl, label: icalLabel }, 'ical', () => {
                    setIcalUrl('');
                    setIcalLabel('');
                  });
                }}
              >
                <Input value={icalUrl} onChange={(e) => setIcalUrl(e.target.value)} placeholder="https://… .ics" aria-label={t('icalUrl')} />
                <Input value={icalLabel} onChange={(e) => setIcalLabel(e.target.value)} placeholder={t('icalName')} aria-label={t('icalName')} />
                <Button type="submit" disabled={!icalUrl.trim() || busy === 'ical'}>
                  {busy === 'ical' && <Loader2 className="size-4 animate-spin" />} {t('add')}
                </Button>
              </form>
              <p className="text-xs text-muted-foreground">{t('icalHint')}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-foreground">Calendly</CardTitle>
              <CardDescription>{t('calendlyDesc')}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {calendly ? (
                <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{calendly.external_account ?? 'Calendly'}</p>
                    {status(calendly)}
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void remove(calendly)} aria-label={t('disconnect')}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ) : (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void add({ provider: 'calendly', token: calendlyToken }, 'calendly', () => setCalendlyToken(''));
                  }}
                >
                  <Input
                    type="password"
                    autoComplete="off"
                    value={calendlyToken}
                    onChange={(e) => setCalendlyToken(e.target.value)}
                    placeholder={t('calendlyToken')}
                    aria-label={t('calendlyToken')}
                  />
                  <Button type="submit" disabled={calendlyToken.trim().length < 20 || busy === 'calendly'}>
                    {busy === 'calendly' && <Loader2 className="size-4 animate-spin" />} {t('connect', { name: 'Calendly' })}
                  </Button>
                </form>
              )}
              <p className="text-xs text-muted-foreground">{t('calendlyHint')}</p>
            </CardContent>
          </Card>
        </div>
      )}
    </section>
  );
}

function Toggle({ label, desc, checked, onChange }: { label: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground">{desc}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}
