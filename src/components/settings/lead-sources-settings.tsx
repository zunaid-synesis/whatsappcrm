'use client';

import { PhoneCountrySettings } from './phone-country-settings';
import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, FileSpreadsheet, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useCan } from '@/hooks/use-can';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import { SELECT, api, fetchMembers, fetchStages, type Member, type StageWithCount } from '@/components/leads/shared';
import { SettingsPanelHead } from './settings-panel-head';
import { AddSheetDialog } from './add-sheet-dialog';
import { LeadAssignmentSettings } from './lead-assignment-settings';
import { StageReasonsSettings } from './stage-reasons-settings';
import { TaskTypesSettings } from './task-types-settings';

const GOOGLE_CONNECT_URL = `/api/leads/sources/google/connect`;

export interface Source {
  id: string;
  kind: 'facebook_form' | 'google_sheet';
  name: string;
  external_id: string;
  sheet_name: string;
  enabled: boolean;
  stage_id: string | null;
  owner_id: string | null;
  tag_id: string | null;
  last_synced_at: string | null;
  last_lead_at: string | null;
  last_error: string | null;
  imported_count: number;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

interface Connection {
  connected: boolean;
  name: string | null;
  status: 'active' | 'error' | null;
  last_error: string | null;
}

interface Overview {
  facebook: Connection & { messengerPage: string | null };
  google: Connection & { configured: boolean };
  sources: Source[];
  tags: Tag[];
}

/** Settings → Lead sources: Facebook Lead Ads and Google Sheets. */
export function LeadSourcesSettings() {
  const t = useTranslations('LeadSources');
  const router = useRouter();
  const params = useSearchParams();
  const canEdit = useCan('edit-settings');
  const [data, setData] = useState<Overview | null>(null);
  const [stages, setStages] = useState<StageWithCount[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [fbToken, setFbToken] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [addSheet, setAddSheet] = useState(false);

  const load = useCallback(() => {
    api<Overview>('/api/leads/sources', { cache: 'no-store' })
      .then(setData)
      .catch((err: Error) => toast.error(err.message));
  }, []);

  useEffect(() => {
    load();
    fetchStages().then(setStages).catch(() => undefined);
    fetchMembers().then(setMembers).catch(() => undefined);
  }, [load]);

  // Coming back from Google.
  useEffect(() => {
    const connected = params.get('connected');
    const error = params.get('error');
    if (!connected && !error) return;
    if (connected) toast.success(t('googleConnected'));
    if (error) toast.error(t(`oauthError_${['denied', 'state', 'not_configured', 'no_refresh'].includes(error) ? error : 'failed'}`));
    router.replace('/settings?tab=lead-sources');
  }, [params, router, t]);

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

  const connectFacebook = (body: Record<string, unknown>, key: string) =>
    run(key, async () => {
      const r = await api<{ page: string; forms: number; added: number; subscribed: boolean }>('/api/leads/sources/facebook', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      toast.success(t('fbConnected', { page: r.page, count: r.forms }));
      if (!r.subscribed) toast.warning(t('fbNotSubscribed'));
      setFbToken('');
      load();
    });

  const disconnect = (provider: 'facebook' | 'google') =>
    run(`off-${provider}`, async () => {
      if (!window.confirm(t(provider === 'facebook' ? 'fbDisconnectConfirm' : 'googleDisconnectConfirm'))) return;
      await api(`/api/leads/sources/${provider}`, { method: 'DELETE' });
      toast.success(t('disconnected'));
      load();
    });

  const patch = async (s: Source, p: Partial<Source>) => {
    setData((d) => (d ? { ...d, sources: d.sources.map((x) => (x.id === s.id ? { ...x, ...p } : x)) } : d));
    try {
      await api(`/api/leads/sources/${s.id}`, { method: 'PATCH', body: JSON.stringify(p) });
    } catch (err) {
      toast.error((err as Error).message);
      load();
    }
  };

  const sync = (s: Source) =>
    run(`sync-${s.id}`, async () => {
      const r = await api<{ created: number; merged: number; invalid: number }>(`/api/leads/sources/${s.id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ days: 90 }),
      });
      toast.success(t('syncResult', { created: r.created, merged: r.merged }));
      if (r.invalid) toast.warning(t('syncInvalid', { count: r.invalid }));
      load();
    });

  const remove = (s: Source) =>
    run(`del-${s.id}`, async () => {
      if (!window.confirm(t('removeConfirm', { name: s.name }))) return;
      await api(`/api/leads/sources/${s.id}`, { method: 'DELETE' });
      load();
    });

  if (!data) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const forms = data.sources.filter((s) => s.kind === 'facebook_form');
  const sheets = data.sources.filter((s) => s.kind === 'google_sheet');
  const rowProps = { stages, members, tags: data.tags, canEdit, busy, onPatch: patch, onSync: sync, onRemove: remove };

  return (
    <div className="space-y-6">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          <a
            href="https://github.com/zunaid-synesis/whatsappcrm/blob/main/docs/lead-sources.md"
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            <ExternalLink className="size-4" /> {t('guide')}
          </a>
        }
      />

      <LeadAssignmentSettings />

      <StageReasonsSettings />
      <TaskTypesSettings />

      <PhoneCountrySettings />

      {/* Facebook Lead Ads */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('fbTitle')}</CardTitle>
          <CardDescription>{t('fbDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.facebook.connected ? (
            <>
              <ConnectionLine conn={data.facebook} label={t('fbPage', { page: data.facebook.name ?? '' })}>
                {canEdit && (
                  <>
                    <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void connectFacebook({}, 'fb-refresh')}>
                      {busy === 'fb-refresh' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t('refreshForms')}
                    </Button>
                    <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void disconnect('facebook')}>
                      {t('disconnect')}
                    </Button>
                  </>
                )}
              </ConnectionLine>
              {forms.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noForms')}</p>
              ) : (
                <div className="divide-y divide-border rounded-md border border-border">
                  {forms.map((s) => (
                    <SourceRow key={s.id} source={s} {...rowProps} />
                  ))}
                </div>
              )}
            </>
          ) : canEdit ? (
            <div className="space-y-3">
              {data.facebook.messengerPage && (
                <Button disabled={!!busy} onClick={() => void connectFacebook({ use_messenger: true }, 'fb-messenger')}>
                  {busy === 'fb-messenger' && <Loader2 className="size-4 animate-spin" />}
                  {t('useMessengerPage', { page: data.facebook.messengerPage })}
                </Button>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  type="password"
                  autoComplete="off"
                  value={fbToken}
                  onChange={(e) => setFbToken(e.target.value)}
                  placeholder={t('tokenPlaceholder')}
                  aria-label={t('tokenPlaceholder')}
                />
                <Button
                  variant={data.facebook.messengerPage ? 'outline' : 'default'}
                  disabled={!!busy || !fbToken.trim()}
                  onClick={() => void connectFacebook({ token: fbToken }, 'fb-token')}
                >
                  {busy === 'fb-token' && <Loader2 className="size-4 animate-spin" />}
                  {t('connect')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('fbPermissionHint')}</p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
          )}
        </CardContent>
      </Card>

      {/* Google Sheets */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('sheetsTitle')}</CardTitle>
          <CardDescription>{t('sheetsDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!data.google.configured && !data.google.connected ? (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" /> {t('googleNotConfigured')}
            </p>
          ) : data.google.connected ? (
            <>
              <ConnectionLine conn={data.google} label={t('googleAccount', { email: data.google.name ?? '' })}>
                {canEdit && (
                  <>
                    <Button size="sm" disabled={!!busy} onClick={() => setAddSheet(true)}>
                      <Plus className="size-4" /> {t('addSheet')}
                    </Button>
                    <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void disconnect('google')}>
                      {t('disconnect')}
                    </Button>
                  </>
                )}
              </ConnectionLine>
              {sheets.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noSheets')}</p>
              ) : (
                <div className="divide-y divide-border rounded-md border border-border">
                  {sheets.map((s) => (
                    <SourceRow key={s.id} source={s} {...rowProps} />
                  ))}
                </div>
              )}
            </>
          ) : canEdit ? (
            // A full page load: this goes to Google's sign-in.
            <a href={GOOGLE_CONNECT_URL} className={buttonVariants()}>
              <FileSpreadsheet className="size-4" /> {t('connectGoogle')}
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">{t('adminOnly')}</p>
          )}
        </CardContent>
      </Card>

      {addSheet && (
        <AddSheetDialog
          stages={stages}
          members={members}
          tags={data.tags}
          onClose={() => setAddSheet(false)}
          onAdded={() => {
            setAddSheet(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function ConnectionLine({ conn, label, children }: { conn: Connection; label: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm font-medium">
          {conn.status === 'error' ? <AlertTriangle className="size-4 text-amber-500" /> : <CheckCircle2 className="size-4 text-emerald-500" />}
          {label}
        </p>
        {conn.status === 'error' && conn.last_error && <p className="mt-1 text-xs text-destructive">{conn.last_error}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function SourceRow({
  source: s,
  stages,
  members,
  tags,
  canEdit,
  busy,
  onPatch,
  onSync,
  onRemove,
}: {
  source: Source;
  stages: StageWithCount[];
  members: Member[];
  tags: Tag[];
  canEdit: boolean;
  busy: string | null;
  onPatch: (s: Source, p: Partial<Source>) => void;
  onSync: (s: Source) => void;
  onRemove: (s: Source) => void;
}) {
  const t = useTranslations('LeadSources');
  const dateLocale = getDateLocale(useLocale());
  const ago = (iso: string | null) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true, locale: dateLocale }) : t('never'));
  const sheet = s.kind === 'google_sheet';
  return (
    <div className={cn('space-y-2 p-3', !s.enabled && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-3">
        <Switch checked={s.enabled} disabled={!canEdit} onCheckedChange={(v) => onPatch(s, { enabled: v })} aria-label={t('enabled', { name: s.name })} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{s.name}</p>
          <p className="text-xs text-muted-foreground">
            {t('stats', { count: s.imported_count, last: ago(s.last_lead_at) })}
            {sheet && ` · ${t('checked', { when: ago(s.last_synced_at) })}`}
          </p>
        </div>
        {canEdit && (
          <div className="flex gap-1">
            <Button variant="outline" size="sm" disabled={!!busy} onClick={() => onSync(s)} title={sheet ? undefined : t('import90Hint')}>
              {busy === `sync-${s.id}` ? <Loader2 className="size-4 animate-spin" /> : sheet ? <RefreshCw className="size-4" /> : <Download className="size-4" />}
              {sheet ? t('syncNow') : t('import90')}
            </Button>
            {sheet && (
              <Button variant="ghost" size="icon-sm" disabled={!!busy} onClick={() => onRemove(s)} aria-label={t('remove')}>
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        )}
      </div>
      {s.last_error && <p className="text-xs text-destructive">{s.last_error}</p>}
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="space-y-1 text-xs text-muted-foreground">
          <span>{t('startStage')}</span>
          <select className={`${SELECT} w-full`} disabled={!canEdit} value={s.stage_id ?? ''} onChange={(e) => onPatch(s, { stage_id: e.target.value || null })}>
            <option value="">{t('firstStage')}</option>
            {stages.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span>{t('assignTo')}</span>
          <select className={`${SELECT} w-full`} disabled={!canEdit} value={s.owner_id ?? ''} onChange={(e) => onPatch(s, { owner_id: e.target.value || null })}>
            <option value="">{t('pool')}</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span>{t('tag')}</span>
          <select className={`${SELECT} w-full`} disabled={!canEdit} value={s.tag_id ?? ''} onChange={(e) => onPatch(s, { tag_id: e.target.value || null })}>
            <option value="">{t('noTag')}</option>
            {tags.map((tg) => (
              <option key={tg.id} value={tg.id}>
                {tg.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
