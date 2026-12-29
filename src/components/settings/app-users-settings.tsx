'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2, RefreshCw, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/components/leads/shared';
import { AppUserMatching } from './app-user-matching';
import { MIXPANEL_APP_DEFAULTS, type DatabaseConfig, type MixpanelAppConfig } from '@/lib/app-users/core';

interface Last {
  at: string;
  users: number;
  events: number;
  linked: number;
  complete: boolean;
  error?: string | null;
}
interface Settings {
  mixpanel: { connected: boolean; enabled: boolean; app: MixpanelAppConfig; last: Last | null } | null;
  database: { enabled: boolean; config: DatabaseConfig; has_url: boolean; sync_every_minutes: number; last: Last | null } | null;
}
interface TestResult {
  ok: boolean;
  error?: string;
  accounts?: { columns: string[]; rows: number; usable: number; time_column: string | null };
  events?: { columns: string[]; rows: number; usable: number } | null;
}

const EMPTY_DB: DatabaseConfig = {
  engine: 'postgres',
  ssl: 'require',
  accounts_query: 'SELECT id, full_name AS name, email, phone, created_at, updated_at, last_seen_at, plan\nFROM users\nWHERE updated_at >= :since',
  events_query: 'SELECT id, user_id, event_name AS name, created_at AS occurred_at, duration_seconds, recording_url, transcript\nFROM user_events\nWHERE created_at >= :since',
  lookback_days: 30,
};
const EVERY = [15, 30, 60, 180, 360, 720, 1440];
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

/** Settings → Data sources → App users: what to pull from Mixpanel, or which database to read. */
export function AppUsersSettings() {
  const t = useTranslations('AppUsersSettings');
  const [s, setS] = useState<Settings | null>(null);
  const [mp, setMp] = useState<MixpanelAppConfig>(MIXPANEL_APP_DEFAULTS);
  const [eventNames, setEventNames] = useState<string[] | null>(null);
  const [db, setDb] = useState<DatabaseConfig>(EMPTY_DB);
  const [dbUrl, setDbUrl] = useState('');
  const [dbEnabled, setDbEnabled] = useState(true);
  const [dbEvery, setDbEvery] = useState(60);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<Settings>('/api/app-users/settings', { cache: 'no-store' })
      .then((r) => {
        setS(r);
        if (r.mixpanel) setMp(r.mixpanel.app);
        if (r.database) {
          setDb(r.database.config);
          setDbEnabled(r.database.enabled);
          setDbEvery(r.database.sync_every_minutes);
        }
      })
      .catch((err: Error) => toast.error(err.message));
  }, []);
  useEffect(load, [load]);

  const run = async (k: string, fn: () => Promise<void>) => {
    setBusy(k);
    try {
      await fn();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const loadEvents = () => run('events', async () => setEventNames((await api<{ events: string[] }>('/api/app-users/settings/events')).events));
  const toggleEvent = (e: string) => setMp((m) => ({ ...m, events: m.events.includes(e) ? m.events.filter((x) => x !== e) : [...m.events, e] }));
  const saveMp = (enabled = mp.enabled) =>
    run('mp', async () => {
      await api('/api/app-users/settings', { method: 'PUT', body: JSON.stringify({ mixpanel: { ...mp, enabled } }) });
      toast.success(t('saved'));
      load();
    });
  const dbBody = () => ({ ...db, url: dbUrl || undefined, enabled: dbEnabled, sync_every_minutes: dbEvery });
  const saveDb = () =>
    run('db', async () => {
      await api('/api/app-users/settings', { method: 'PUT', body: JSON.stringify({ database: dbBody() }) });
      setDbUrl('');
      toast.success(t('saved'));
      load();
    });
  const testDb = () => run('test', async () => setTest(await api<TestResult>('/api/app-users/settings/test', { method: 'POST', body: JSON.stringify(dbBody()) })));
  const remove = (source: 'mixpanel' | 'database') =>
    run(`rm-${source}`, async () => {
      if (!window.confirm(t(source === 'database' ? 'confirmRemoveDb' : 'confirmRemoveMp'))) return;
      await api(`/api/app-users/settings?source=${source}`, { method: 'DELETE' });
      if (source === 'database') {
        setDb(EMPTY_DB);
        setTest(null);
      }
      load();
    });
  const syncNow = () =>
    run('sync', async () => {
      await api('/api/app-users/sync', { method: 'POST' });
      toast.success(t('syncStarted'));
    });

  const lastLine = (l: Last | null) =>
    l ? (
      <p className={l.error ? 'text-xs text-red-600 dark:text-red-400' : 'text-xs text-muted-foreground'}>
        {l.error ? t('lastError', { error: l.error }) : t('lastSync', { at: new Date(l.at).toLocaleString(), users: l.users, events: l.events, linked: l.linked })}
        {!l.error && !l.complete && ` ${t('moreNext')}`}
      </p>
    ) : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>
          {t('desc')}{' '}
          <Link href="/app-users" className="text-primary hover:underline">
            {t('open')}
          </Link>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!s ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          <>
            {/* From Mixpanel */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{t('fromMixpanel')}</h3>
                {s.mixpanel?.connected && <Switch checked={mp.enabled} aria-label={t('syncAllMixpanel')} onCheckedChange={(v) => { setMp((m) => ({ ...m, enabled: v })); void saveMp(v); }} />}
              </div>
              {!s.mixpanel?.connected ? (
                <p className="text-sm text-muted-foreground">{t('connectMixpanelFirst')}</p>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">{t('mixpanelHint')}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(['name_property', 'email_property', 'phone_property', 'created_property'] as const).map((k) => (
                      <div key={k} className="space-y-1">
                        <Label className="text-xs">{t(k)}</Label>
                        <Input value={mp[k]} maxLength={100} onChange={(e) => setMp((m) => ({ ...m, [k]: e.target.value }))} />
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs">{t('eventsToKeep', { count: mp.events.length })}</Label>
                      <Button variant="ghost" size="sm" disabled={busy === 'events'} onClick={() => void loadEvents()}>
                        {busy === 'events' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t('loadEvents')}
                      </Button>
                    </div>
                    <div className="flex max-h-48 flex-wrap gap-1 overflow-y-auto rounded-md border border-border p-2">
                      {[...new Set([...mp.events, ...(eventNames ?? [])])].map((e) => (
                        <button key={e} type="button" onClick={() => toggleEvent(e)} aria-pressed={mp.events.includes(e)} className={mp.events.includes(e) ? 'rounded bg-primary px-2 py-0.5 text-xs text-primary-foreground' : 'rounded bg-muted px-2 py-0.5 text-xs hover:bg-muted/70'}>
                          {e}
                        </button>
                      ))}
                      {!mp.events.length && !eventNames && <span className="text-xs text-muted-foreground">{t('noEventsYet')}</span>}
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label className="text-xs">{t('duration_property')}</Label>
                      <div className="flex gap-1">
                        <Input value={mp.duration_property} maxLength={100} placeholder="duration" onChange={(e) => setMp((m) => ({ ...m, duration_property: e.target.value }))} />
                        <select className={selectCls} aria-label={t('unit')} value={mp.duration_unit} onChange={(e) => setMp((m) => ({ ...m, duration_unit: e.target.value as MixpanelAppConfig['duration_unit'] }))}>
                          {(['seconds', 'minutes', 'milliseconds'] as const).map((u) => (
                            <option key={u} value={u}>
                              {t(`unit_${u}`)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t('recording_property')}</Label>
                      <Input value={mp.recording_property} maxLength={100} placeholder="recording_url" onChange={(e) => setMp((m) => ({ ...m, recording_property: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t('transcript_property')}</Label>
                      <Input value={mp.transcript_property} maxLength={100} placeholder="transcript" onChange={(e) => setMp((m) => ({ ...m, transcript_property: e.target.value }))} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Label className="text-xs">{t('lookback')}</Label>
                    <Input type="number" min={1} max={365} className="h-9 w-20" value={mp.lookback_days} onChange={(e) => setMp((m) => ({ ...m, lookback_days: Number(e.target.value) }))} />
                    <span className="flex-1" />
                    {mp.enabled && (
                      <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove('mixpanel')}>
                        {t('removeMixpanelUsers')}
                      </Button>
                    )}
                    <Button size="sm" disabled={busy === 'mp'} onClick={() => void saveMp()}>
                      {busy === 'mp' && <Loader2 className="size-4 animate-spin" />} {t('save')}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">{t('transcriptNote')}</p>
                  {lastLine(s.mixpanel.last)}
                </>
              )}
            </section>

            {/* From your database */}
            <section className="space-y-3 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">{t('fromDatabase')}</h3>
                {s.database && <Switch checked={dbEnabled} aria-label={t('dbOn')} onCheckedChange={setDbEnabled} />}
              </div>
              <p className="text-xs text-muted-foreground">{t('dbHint')}</p>
              <div className="flex flex-wrap gap-2">
                <select className={selectCls} aria-label={t('engine')} value={db.engine} onChange={(e) => setDb((d) => ({ ...d, engine: e.target.value as DatabaseConfig['engine'] }))}>
                  <option value="postgres">PostgreSQL</option>
                  <option value="mysql">MySQL / MariaDB</option>
                </select>
                <select className={selectCls} aria-label={t('ssl')} value={db.ssl} onChange={(e) => setDb((d) => ({ ...d, ssl: e.target.value as DatabaseConfig['ssl'] }))}>
                  {(['require', 'verify', 'off'] as const).map((m) => (
                    <option key={m} value={m}>
                      {t(`ssl_${m}`)}
                    </option>
                  ))}
                </select>
                <select className={selectCls} aria-label={t('every')} value={dbEvery} onChange={(e) => setDbEvery(Number(e.target.value))}>
                  {EVERY.map((m) => (
                    <option key={m} value={m}>
                      {t('everyMinutes', { count: m })}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('url')}</Label>
                <Input type="password" autoComplete="off" value={dbUrl} placeholder={s.database?.has_url ? t('urlSaved') : db.engine === 'postgres' ? 'postgres://readonly:…@db.example.com:5432/app' : 'mysql://readonly:…@db.example.com:3306/app'} onChange={(e) => setDbUrl(e.target.value)} />
                <p className="text-xs text-muted-foreground">{t('urlHint')}</p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('accountsQuery')}</Label>
                <Textarea rows={4} className="font-mono text-xs" value={db.accounts_query} onChange={(e) => setDb((d) => ({ ...d, accounts_query: e.target.value }))} />
                <p className="text-xs text-muted-foreground">{t('accountsHint')}</p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{t('eventsQuery')}</Label>
                <Textarea rows={4} className="font-mono text-xs" value={db.events_query} onChange={(e) => setDb((d) => ({ ...d, events_query: e.target.value }))} />
                <p className="text-xs text-muted-foreground">{t('eventsHint')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-xs">{t('lookback')}</Label>
                <Input type="number" min={1} max={365} className="h-9 w-20" value={db.lookback_days} onChange={(e) => setDb((d) => ({ ...d, lookback_days: Number(e.target.value) }))} />
                <span className="flex-1" />
                {s.database && (
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void remove('database')}>
                    {t('removeDb')}
                  </Button>
                )}
                <Button variant="outline" size="sm" disabled={busy === 'test'} onClick={() => void testDb()}>
                  {busy === 'test' && <Loader2 className="size-4 animate-spin" />} {t('test')}
                </Button>
                <Button size="sm" disabled={busy === 'db'} onClick={() => void saveDb()}>
                  {busy === 'db' && <Loader2 className="size-4 animate-spin" />} {t('save')}
                </Button>
              </div>
              {test && (
                <div className="rounded-md border border-border p-3 text-xs">
                  {test.ok ? (
                    <div className="space-y-1">
                      <p className="flex items-center gap-1 font-medium text-green-700 dark:text-green-400">
                        <CheckCircle2 className="size-4" /> {t('testOk')}
                      </p>
                      {test.accounts && <p>{t('testAccounts', { rows: test.accounts.rows, usable: test.accounts.usable, columns: test.accounts.columns.join(', ') })}</p>}
                      {test.accounts && !test.accounts.time_column && <p className="text-amber-700 dark:text-amber-400">{t('noTimeColumn')}</p>}
                      {test.events && <p>{t('testEvents', { rows: test.events.rows, usable: test.events.usable, columns: test.events.columns.join(', ') })}</p>}
                    </div>
                  ) : (
                    <p className="flex items-center gap-1 text-red-600 dark:text-red-400">
                      <XCircle className="size-4" /> {test.error}
                    </p>
                  )}
                </div>
              )}
              {lastLine(s.database?.last ?? null)}
            </section>

            {(s.database || s.mixpanel?.app.enabled) && (
              <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">{t('cronNote')}</p>
                <Button variant="outline" size="sm" disabled={busy === 'sync'} onClick={() => void syncNow()}>
                  {busy === 'sync' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t('syncNow')}
                </Button>
              </div>
            )}

            {(s.database || s.mixpanel?.app.enabled) && <AppUserMatching />}
          </>
        )}
      </CardContent>
    </Card>
  );
}
