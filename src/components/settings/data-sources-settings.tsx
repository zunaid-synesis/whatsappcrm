'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Copy, Loader2, Plus, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCan } from '@/hooks/use-can';
import { DEFAULT_MIXPANEL, FIELD_KINDS, SYNC_EVERY, type FieldKind, type LeadMatchField, type MixpanelConfig } from '@/lib/data-sources/core';

const MATCH_FIELDS: LeadMatchField[] = ['phone', 'email', 'app_user_id'];
const FIELD_LABEL: Record<LeadMatchField, 'fieldPhone' | 'fieldEmail' | 'fieldAppUserId'> = { phone: 'fieldPhone', email: 'fieldEmail', app_user_id: 'fieldAppUserId' };
const DEFAULT_PROP: Record<LeadMatchField, string> = { phone: '$phone', email: '$email', app_user_id: '' };
import { SettingsPanelHead } from './settings-panel-head';
import { AppUsersSettings } from './app-users-settings';

const SELECT = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60';

interface MixpanelState {
  enabled: boolean;
  config: MixpanelConfig;
  has_secret: boolean;
  sync_every_minutes: number;
  last_sync_at: string | null;
  events_cursor: string | null;
  last_error: string | null;
  last_stats: { checked?: number; matched?: number; events?: number; leads_updated?: number } | null;
}

interface Field {
  id: string;
  label: string;
  kind: FieldKind;
  event_name: string | null;
  property: string | null;
  lookback_days: number | null;
  enabled: boolean;
}

interface FieldDraft {
  id: string | null;
  label: string;
  kind: FieldKind;
  event_name: string;
  property: string;
  lookback_days: string;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');

async function send(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((j.error as string) || `Error ${res.status}`);
  return j;
}

/** Settings → Data sources: Mixpanel, activity fields and the generic webhook. */
export function DataSourcesSettings() {
  const t = useTranslations('DataSources');
  const canEdit = useCan('edit-settings');

  // Mixpanel
  const [mp, setMp] = useState<MixpanelState | null>(null);
  const [form, setForm] = useState({ ...DEFAULT_MIXPANEL, secret: '', enabled: true, sync_every_minutes: 60 });
  const [busy, setBusy] = useState<string | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);

  // Fields
  const [fields, setFields] = useState<Field[] | null>(null);
  const [draft, setDraft] = useState<FieldDraft | null>(null);

  // Profile property picker
  const [props, setProps] = useState<{ name: string; count: number; sample: string | null }[] | null>(null);
  const [sampled, setSampled] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [propFilter, setPropFilter] = useState('');

  // Webhook
  const [hook, setHook] = useState<{ enabled: boolean; last_sync_at: string | null } | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const loadMp = () =>
    fetch('/api/data-sources/mixpanel')
      .then((r) => (r.ok ? r.json() : { mixpanel: null }))
      .then((d: { mixpanel: MixpanelState | null }) => {
        setMp(d.mixpanel);
        if (d.mixpanel) setForm({ ...d.mixpanel.config, secret: '', enabled: d.mixpanel.enabled, sync_every_minutes: d.mixpanel.sync_every_minutes });
      })
      .catch(() => setMp(null));
  const loadFields = () =>
    fetch('/api/data-sources/fields')
      .then((r) => (r.ok ? r.json() : { fields: [] }))
      .then((d: { fields: Field[] }) => setFields(d.fields ?? []))
      .catch(() => setFields([]));
  const loadHook = () =>
    fetch('/api/data-sources/webhook')
      .then((r) => (r.ok ? r.json() : { webhook: null }))
      .then((d: { webhook: typeof hook }) => setHook(d.webhook))
      .catch(() => setHook(null));

  useEffect(() => {
    if (!canEdit) return;
    void loadMp();
    void loadFields();
    void loadHook();
  }, [canEdit]);

  if (!canEdit) {
    return (
      <div className="space-y-4">
        <SettingsPanelHead title={t('title')} description={t('desc')} />
        <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
      </div>
    );
  }

  const toggleRule = (f: LeadMatchField) =>
    setForm((x) => ({
      ...x,
      match: x.match.some((r) => r.field === f)
        ? x.match.filter((r) => r.field !== f)
        : MATCH_FIELDS.filter((k) => k === f || x.match.some((r) => r.field === k)).map((k) => x.match.find((r) => r.field === k) ?? { field: k, property: DEFAULT_PROP[k] || null }),
    }));
  const setRuleProp = (f: LeadMatchField, property: string) =>
    setForm((x) => ({ ...x, match: x.match.map((r) => (r.field === f ? { ...r, property } : r)) }));

  // Profile mode can't use the app user id; user-id mode sends no properties.
  const mpBody = () => ({
    ...form,
    secret: form.secret || undefined,
    match: form.match
      .filter((r) => form.match_mode === 'distinct_id' || r.field !== 'app_user_id')
      .map((r) => ({ field: r.field, property: form.match_mode === 'profile_property' ? r.property : null })),
  });

  const runTest = async () => {
    setBusy('test');
    setTest(null);
    try {
      const j = await send('/api/data-sources/mixpanel/test', 'POST', mpBody());
      if (j.ok) {
        const list = (j.events as string[]) ?? [];
        setEvents(list);
        setTest({ ok: true, text: t('testOk', { count: list.length }) });
      } else setTest({ ok: false, text: String(j.error) });
    } catch (err) {
      setTest({ ok: false, text: err instanceof Error ? err.message : t('failed') });
    } finally {
      setBusy(null);
    }
  };

  const saveMp = async () => {
    setBusy('save');
    try {
      const j = await send('/api/data-sources/mixpanel', 'PUT', mpBody());
      toast.success(j.restarted ? t('savedRestart') : t('saved'));
      await loadMp();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    setBusy('sync');
    try {
      const j = await send('/api/data-sources/mixpanel/sync', 'POST');
      if (j.ok) {
        const s = j.stats as { matched: number; events: number; leads_updated: number };
        toast.success(t('syncDone', { matched: s.matched, events: s.events, leads: s.leads_updated }));
      } else toast.error(String(j.error));
      await loadMp();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!window.confirm(t('disconnectConfirm'))) return;
    await send('/api/data-sources/mixpanel', 'DELETE').catch(() => {});
    setForm({ ...DEFAULT_MIXPANEL, secret: '', enabled: true, sync_every_minutes: 60 });
    setTest(null);
    await loadMp();
  };

  const saveField = async () => {
    if (!draft) return;
    setBusy('field');
    try {
      const body = { label: draft.label, kind: draft.kind, event_name: draft.event_name, property: draft.property, lookback_days: draft.lookback_days || null };
      await send(draft.id ? `/api/data-sources/fields/${draft.id}` : '/api/data-sources/fields', draft.id ? 'PATCH' : 'POST', body);
      setDraft(null);
      await loadFields();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(null);
    }
  };

  const removeField = async (f: Field) => {
    if (!window.confirm(t('fieldDeleteConfirm', { name: f.label }))) return;
    await send(`/api/data-sources/fields/${f.id}`, 'DELETE').catch(() => {});
    await loadFields();
  };

  const loadProps = async () => {
    setBusy('props');
    try {
      const j = await send('/api/data-sources/mixpanel/properties', 'POST');
      setProps((j.properties as { name: string; count: number; sample: string | null }[]) ?? []);
      setSampled(Number(j.sampled) || 0);
      setPicked(new Set());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(null);
    }
  };

  const addProps = async () => {
    setBusy('addProps');
    try {
      const j = await send('/api/data-sources/fields/bulk', 'POST', { properties: [...picked] });
      toast.success(t('propsAdded', { count: Number(j.added) || 0 }));
      setProps(null);
      setPicked(new Set());
      await loadFields();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    } finally {
      setBusy(null);
    }
  };

  const newToken = async () => {
    if (hook?.enabled && !window.confirm(t('tokenReplaceConfirm'))) return;
    try {
      const j = await send('/api/data-sources/webhook', 'POST');
      setToken(String(j.token));
      await loadHook();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('failed'));
    }
  };

  const offHook = async () => {
    if (!window.confirm(t('hookOffConfirm'))) return;
    await send('/api/data-sources/webhook', 'DELETE').catch(() => {});
    setToken(null);
    await loadHook();
  };

  const needsEvent = draft && draft.kind !== 'profile_property';
  const needsProp = draft && (draft.kind === 'event_property' || draft.kind === 'profile_property');
  const ingestUrl = typeof window !== 'undefined' ? `${window.location.origin}/api/data-sources/ingest` : '/api/data-sources/ingest';

  return (
    <div className="space-y-4">
      <SettingsPanelHead title={t('title')} description={t('desc')} />

      {/* Mixpanel connection */}
      <Card>
        <CardHeader>
          <CardTitle>{t('mpTitle')}</CardTitle>
          <CardDescription>{t('mpDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="mp-region">{t('region')}</Label>
              <select id="mp-region" className={SELECT} value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value as MixpanelConfig['region'] })}>
                <option value="us">{t('regionUs')}</option>
                <option value="eu">{t('regionEu')}</option>
                <option value="in">{t('regionIn')}</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="mp-project">{t('projectId')}</Label>
              <Input id="mp-project" inputMode="numeric" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value.trim() })} placeholder="1234567" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mp-user">{t('username')}</Label>
              <Input id="mp-user" autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="crm-sync.123abc.mp-service-account" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mp-secret">{t('secret')}</Label>
              <Input
                id="mp-secret"
                type="password"
                autoComplete="new-password"
                value={form.secret}
                onChange={(e) => setForm({ ...form, secret: e.target.value })}
                placeholder={mp?.has_secret ? t('secretKept') : ''}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('serviceAccountHint')}</p>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="mp-mode">{t('matchMode')}</Label>
              <select id="mp-mode" className={SELECT} value={form.match_mode} onChange={(e) => setForm({ ...form, match_mode: e.target.value as MixpanelConfig['match_mode'] })}>
                <option value="profile_property">{t('modeProfile')}</option>
                <option value="distinct_id">{t('modeDistinct')}</option>
              </select>
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('matchWith')}</legend>
            {MATCH_FIELDS.filter((f) => form.match_mode === 'distinct_id' || f !== 'app_user_id').map((f) => {
              const rule = form.match.find((r) => r.field === f);
              return (
                <div key={f} className="flex flex-wrap items-center gap-3">
                  <label className="flex w-40 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4" checked={!!rule} onChange={() => toggleRule(f)} />
                    {t(FIELD_LABEL[f])}
                  </label>
                  {rule && form.match_mode === 'profile_property' && (
                    <Input
                      aria-label={t('matchPropertyFor', { field: t(FIELD_LABEL[f]) })}
                      className="h-8 max-w-56"
                      value={rule.property ?? ''}
                      onChange={(e) => setRuleProp(f, e.target.value)}
                      placeholder={DEFAULT_PROP[f]}
                    />
                  )}
                </div>
              );
            })}
          </fieldset>
          <p className="text-xs text-muted-foreground">{form.match_mode === 'profile_property' ? t('modeProfileHint') : t('modeDistinctHint')}</p>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="mp-lookback">{t('lookback')}</Label>
              <Input id="mp-lookback" type="number" min={1} max={365} value={form.lookback_days} onChange={(e) => setForm({ ...form, lookback_days: Number(e.target.value) })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mp-every">{t('every')}</Label>
              <select id="mp-every" className={SELECT} value={form.sync_every_minutes} onChange={(e) => setForm({ ...form, sync_every_minutes: Number(e.target.value) })}>
                {SYNC_EVERY.map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? t('minutes', { n: m }) : t('hours', { n: m / 60 })}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" className="size-4" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              {t('enabled')}
            </label>
          </div>

          {test && (
            <p className={`flex items-center gap-1.5 text-sm ${test.ok ? 'text-emerald-600' : 'text-destructive'}`}>
              {test.ok ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />} {test.text}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => void runTest()} disabled={busy !== null}>
              {busy === 'test' && <Loader2 className="size-4 animate-spin" />} {t('test')}
            </Button>
            <Button onClick={() => void saveMp()} disabled={busy !== null}>
              {busy === 'save' && <Loader2 className="size-4 animate-spin" />} {t('save')}
            </Button>
            {mp && (
              <>
                <Button variant="outline" onClick={() => void syncNow()} disabled={busy !== null || !mp.enabled}>
                  {busy === 'sync' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t('syncNow')}
                </Button>
                <Button variant="ghost" className="ml-auto text-destructive" onClick={() => void disconnect()} disabled={busy !== null}>
                  {t('disconnect')}
                </Button>
              </>
            )}
          </div>

          {mp && (
            <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
              <p>{t('lastSync', { when: when(mp.last_sync_at) })}</p>
              {mp.last_stats && (
                <p>{t('lastStats', { matched: mp.last_stats.matched ?? 0, events: mp.last_stats.events ?? 0, leads: mp.last_stats.leads_updated ?? 0 })}</p>
              )}
              {mp.events_cursor && <p>{t('cursor', { day: mp.events_cursor })}</p>}
              {mp.last_error && <p className="text-destructive">{mp.last_error}</p>}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Activity fields */}
      <Card>
        <CardHeader>
          <CardTitle>{t('fieldsTitle')}</CardTitle>
          <CardDescription>{t('fieldsDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {fields === null ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : fields.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noFields')}</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {fields.map((f) => (
                <li key={f.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{f.label}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {t(`kind.${f.kind}`)}
                      {f.event_name ? ` · ${f.event_name}` : ''}
                      {f.property ? ` · ${f.property}` : ''}
                      {f.lookback_days ? ` · ${t('lastDays', { n: f.lookback_days })}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setDraft({ id: f.id, label: f.label, kind: f.kind, event_name: f.event_name ?? '', property: f.property ?? '', lookback_days: f.lookback_days?.toString() ?? '' })
                    }
                  >
                    {t('edit')}
                  </Button>
                  <Button variant="ghost" size="sm" className="text-destructive" aria-label={t('delete')} onClick={() => void removeField(f)}>
                    <Trash2 className="size-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {draft ? (
            <div className="space-y-3 rounded-md border border-border p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="af-label">{t('fieldLabel')}</Label>
                  <Input id="af-label" maxLength={60} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder={t('fieldLabelPh')} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="af-kind">{t('fieldKind')}</Label>
                  <select id="af-kind" className={SELECT} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as FieldKind })}>
                    {FIELD_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`kind.${k}`)}
                      </option>
                    ))}
                  </select>
                </div>
                {needsEvent && (
                  <div className="space-y-1">
                    <Label htmlFor="af-event">{t('eventName')}</Label>
                    <Input id="af-event" list="mp-events" value={draft.event_name} onChange={(e) => setDraft({ ...draft, event_name: e.target.value })} placeholder="App Installed" />
                    <datalist id="mp-events">
                      {events.map((e) => (
                        <option key={e} value={e} />
                      ))}
                    </datalist>
                  </div>
                )}
                {needsProp && (
                  <div className="space-y-1">
                    <Label htmlFor="af-prop">{draft.kind === 'profile_property' ? t('profileProperty') : t('eventProperty')}</Label>
                    <Input id="af-prop" value={draft.property} onChange={(e) => setDraft({ ...draft, property: e.target.value })} placeholder={draft.kind === 'profile_property' ? 'plan' : 'meeting_time'} />
                  </div>
                )}
                {needsEvent && (
                  <div className="space-y-1">
                    <Label htmlFor="af-days">{t('lookbackField')}</Label>
                    <Input id="af-days" type="number" min={1} max={3650} value={draft.lookback_days} onChange={(e) => setDraft({ ...draft, lookback_days: e.target.value })} placeholder={t('allTime')} />
                  </div>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{t(`kindHint.${draft.kind}`)}</p>
              {events.length === 0 && needsEvent && <p className="text-xs text-muted-foreground">{t('eventsHint')}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setDraft(null)}>
                  {t('cancel')}
                </Button>
                <Button onClick={() => void saveField()} disabled={busy !== null || !draft.label.trim()}>
                  {busy === 'field' && <Loader2 className="size-4 animate-spin" />} {t('saveField')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setDraft({ id: null, label: '', kind: 'happened', event_name: '', property: '', lookback_days: '' })}>
                <Plus className="size-4" /> {t('addField')}
              </Button>
              {mp && !props && (
                <Button variant="outline" size="sm" onClick={() => void loadProps()} disabled={busy !== null}>
                  {busy === 'props' ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t('addProps')}
                </Button>
              )}
            </div>
          )}

          {props && (
            <div className="space-y-2 rounded-md border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">{t('propsTitle', { count: props.length, sampled })}</p>
                <Input className="h-8 max-w-56" value={propFilter} onChange={(e) => setPropFilter(e.target.value)} placeholder={t('propsSearch')} />
              </div>
              <div className="max-h-72 space-y-1 overflow-y-auto">
                {props
                  .filter((p) => !propFilter || p.name.toLowerCase().includes(propFilter.toLowerCase()))
                  .map((p) => {
                    const added = (fields ?? []).some((f) => f.kind === 'profile_property' && f.property === p.name);
                    return (
                      <label key={p.name} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4"
                          checked={added || picked.has(p.name)}
                          disabled={added}
                          onChange={() =>
                            setPicked((s) => {
                              const n = new Set(s);
                              if (n.has(p.name)) n.delete(p.name);
                              else n.add(p.name);
                              return n;
                            })
                          }
                        />
                        <span className="font-mono text-xs">{p.name}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {p.sample ? `“${p.sample}” · ` : ''}
                          {t('propsHave', { count: p.count, sampled })}
                          {added ? ` · ${t('propsAlready')}` : ''}
                        </span>
                      </label>
                    );
                  })}
              </div>
              {props.length === 0 && <p className="text-xs text-muted-foreground">{t('propsNone')}</p>}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setProps(null)}>
                  {t('cancel')}
                </Button>
                <Button size="sm" onClick={() => void addProps()} disabled={busy !== null || picked.size === 0}>
                  {busy === 'addProps' && <Loader2 className="size-4 animate-spin" />} {t('propsAdd', { count: picked.size })}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Generic webhook */}
      <Card>
        <CardHeader>
          <CardTitle>{t('hookTitle')}</CardTitle>
          <CardDescription>{t('hookDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            {hook?.enabled ? t('hookOn', { when: when(hook.last_sync_at) }) : t('hookOff')}
          </p>
          {token && (
            <div className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs font-medium">{t('tokenOnce')}</p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate text-xs">{token}</code>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('copy')}
                  onClick={() => void navigator.clipboard.writeText(token).then(() => toast.success(t('copied')))}
                >
                  <Copy className="size-4" />
                </Button>
              </div>
            </div>
          )}
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-[11px] leading-relaxed">{`POST ${ingestUrl}
Authorization: Bearer <token>
Content-Type: application/json

{
  "lead": { "phone": "+8801712345678" },
  "events": [
    { "name": "Meeting Completed", "time": "2026-12-28T10:00:00Z", "id": "mtg-881" }
  ],
  "profile": { "plan": "pro" }
}`}</pre>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void newToken()}>
              {hook?.enabled ? t('newToken') : t('turnOn')}
            </Button>
            {hook?.enabled && (
              <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void offHook()}>
                {t('turnOff')}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <AppUsersSettings />
    </div>
  );
}
