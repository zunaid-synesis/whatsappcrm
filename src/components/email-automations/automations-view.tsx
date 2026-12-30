'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Pause, Pencil, Play, Plus, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api, fetchMembers, type Member } from '@/components/leads/shared';
import { FilterBuilder, type FilterOptions } from '@/components/filters/filter-builder';
import { EMPTY_EMAIL, EmailComposer, emailPayload, emailReady, type ComposedEmail } from '@/components/bulk-email/email-composer';
import { useAuth } from '@/hooks/use-auth';
import { usePermissions } from '@/hooks/use-permissions';
import type { AppUserFilter } from '@/lib/app-users/audience';
import type { SkipReason } from '@/lib/bulk-email/core';
import { EMPTY_DEFINITION, type FilterDefinition, type SavedFilter } from '@/lib/filters/core';
import { cn } from '@/lib/utils';
import { AppUserFilterFields } from './app-user-filter-fields';

type Audience = 'leads' | 'app_users';
type Mode = 'once' | 'new';
interface Automation {
  id: string;
  name: string;
  audience: Audience;
  filter: Record<string, unknown>;
  subject: string;
  body: string;
  body_html: string | null;
  template_id: string | null;
  mode: Mode;
  send_at: string | null;
  status: 'draft' | 'active' | 'paused' | 'done';
  last_run_at: string | null;
  next_run_at: string | null;
  runs: number;
  emailed: number;
  last_error: string | null;
}
interface Run {
  id: string;
  status: string;
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  created_at: string;
}
interface Preview {
  total: number;
  sending: number;
  skipped: Record<SkipReason, number>;
  samples: { to: string; name: string | null; subject: string; body: string }[];
  emailReady: boolean;
}
interface Draft {
  id: string | null;
  name: string;
  audience: Audience;
  leadSource: 'saved' | 'build';
  savedId: string;
  definition: FilterDefinition;
  appFilter: AppUserFilter;
  email: ComposedEmail;
  mode: Mode;
  when: 'now' | 'later';
  sendAt: string;
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const sel = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const localInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const emptyDraft = (audience: Audience = 'app_users'): Draft => ({
  id: null,
  name: '',
  audience,
  leadSource: 'build',
  savedId: '',
  definition: EMPTY_DEFINITION,
  appFilter: audience === 'app_users' ? { signed_within: 7 } : {},
  email: EMPTY_EMAIL,
  mode: 'new',
  when: 'now',
  sendAt: '',
});

/** Email → Automations: marketing email to filtered leads or app users, once or to every new match. */
export function AutomationsView() {
  const t = useTranslations('EmailAutomations');
  const locale = useLocale();
  const { can, loaded } = usePermissions();
  const allowed = can('email.bulk');
  const [list, setList] = useState<Automation[] | null>(null);
  const [ready, setReady] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [runsFor, setRunsFor] = useState<{ a: Automation; runs: Run[] | null } | null>(null);

  const load = useCallback(() => {
    if (!allowed) return;
    api<{ automations: Automation[]; emailReady: boolean }>('/api/email/automations', { cache: 'no-store' })
      .then((d) => {
        setList(d.automations);
        setReady(d.emailReady);
      })
      .catch((err: Error) => toast.error(err.message));
  }, [allowed]);
  useEffect(load, [load]);

  if (loaded && !allowed) return <p className="p-6 text-sm text-muted-foreground">{t('noAccess')}</p>;

  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const setStatus = async (a: Automation, status: 'active' | 'paused') => {
    try {
      await api(`/api/email/automations/${a.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast.success(status === 'active' ? t('turnedOn') : t('paused'));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const remove = async (a: Automation) => {
    if (!window.confirm(t('deleteConfirm', { name: a.name }))) return;
    try {
      await api(`/api/email/automations/${a.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  const edit = (a: Automation) =>
    setDraft({
      id: a.id,
      name: a.name,
      audience: a.audience,
      leadSource: typeof a.filter.saved_filter_id === 'string' ? 'saved' : 'build',
      savedId: typeof a.filter.saved_filter_id === 'string' ? a.filter.saved_filter_id : '',
      definition: (a.filter.definition as FilterDefinition | undefined) ?? EMPTY_DEFINITION,
      appFilter: a.audience === 'app_users' ? (a.filter as AppUserFilter) : {},
      email: { subject: a.subject, body: a.body, html: a.body_html, templateId: a.template_id },
      mode: a.mode,
      when: a.send_at ? 'later' : 'now',
      sendAt: localInput(a.send_at),
    });
  const openRuns = (a: Automation) => {
    setRunsFor({ a, runs: null });
    api<{ runs: Run[] }>(`/api/email/automations/${a.id}`, { cache: 'no-store' })
      .then((d) => setRunsFor({ a, runs: d.runs }))
      .catch((err: Error) => toast.error(err.message));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/email" className={buttonVariants({ variant: 'ghost', size: 'sm' })} aria-label={t('back')}>
          <ArrowLeft className="size-4" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Zap className="size-5" /> {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button size="sm" onClick={() => setDraft(emptyDraft())}>
          <Plus className="size-4" /> {t('new')}
        </Button>
      </div>

      {!ready && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
          {t('notSetUp')}{' '}
          <Link href="/settings?tab=email" className="underline">
            {t('openSettings')}
          </Link>
        </p>
      )}

      {list === null ? (
        <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />
      ) : list.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center">
          <p className="font-medium">{t('emptyTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('emptyBody')}</p>
        </div>
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border">
          {list.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{a.name}</span>
                  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', a.status === 'active' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : a.status === 'done' ? 'bg-muted text-muted-foreground' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400')}>
                    {t(`status.${a.status}`)}
                  </span>
                  <span className="rounded border border-border px-1.5 text-[11px] text-muted-foreground">{t(`audience.${a.audience}`)}</span>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {a.subject} · {a.mode === 'new' ? t('modeNewShort') : a.send_at ? t('modeOnceAt', { when: fmt(a.send_at) }) : t('modeOnceShort')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('stats', { emailed: a.emailed, runs: a.runs })}
                  {a.last_run_at && ` · ${t('lastRun', { when: fmt(a.last_run_at) })}`}
                  {a.status === 'active' && a.next_run_at && ` · ${t('nextRun', { when: fmt(a.next_run_at) })}`}
                </p>
                {a.last_error && <p className="text-xs text-destructive">{a.last_error}</p>}
              </div>
              <div className="flex items-center gap-1">
                {a.runs > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => openRuns(a)}>
                    {t('history')}
                  </Button>
                )}
                {a.status !== 'done' && (
                  <Button size="sm" variant="ghost" onClick={() => edit(a)} aria-label={t('edit')}>
                    <Pencil className="size-4" />
                  </Button>
                )}
                {(a.status === 'draft' || a.status === 'paused') && (
                  <Button size="sm" variant="outline" onClick={() => void setStatus(a, 'active')}>
                    <Play className="size-4" /> {t('turnOn')}
                  </Button>
                )}
                {a.status === 'active' && (
                  <Button size="sm" variant="outline" onClick={() => void setStatus(a, 'paused')}>
                    <Pause className="size-4" /> {t('pause')}
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => void remove(a)} aria-label={t('delete')}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {draft && (
        <AutomationEditor
          draft={draft}
          onChange={setDraft}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            load();
          }}
        />
      )}

      <Dialog open={!!runsFor} onOpenChange={(o) => !o && setRunsFor(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{runsFor?.a.name}</DialogTitle>
            <DialogDescription>{t('historyDesc')}</DialogDescription>
          </DialogHeader>
          {!runsFor?.runs ? (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto text-sm">
              {runsFor.runs.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 py-2">
                  <span>{fmt(r.created_at)}</span>
                  <span className="text-xs text-muted-foreground">{t('runLine', { sent: r.sent, total: r.total - r.skipped, failed: r.failed })}</span>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Link href="/email/bulk" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              {t('seeAllSends')}
            </Link>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AutomationEditor({ draft, onChange, onClose, onSaved }: { draft: Draft; onChange: (d: Draft) => void; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations('EmailAutomations');
  const tb = useTranslations('BulkEmail');
  const { can } = usePermissions();
  const { user } = useAuth();
  const canBuild = can('leads.filter');
  const [options, setOptions] = useState<FilterOptions | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [saved, setSaved] = useState<SavedFilter[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => {
    setPreview(null);
    onChange({ ...draft, ...patch });
  };

  useEffect(() => {
    if (draft.audience !== 'leads') return;
    api<{ filters: SavedFilter[] }>('/api/filters/saved', { cache: 'no-store' })
      .then((d) => setSaved(d.filters))
      .catch(() => undefined);
    if (!canBuild) return;
    api<FilterOptions>('/api/filters/options', { cache: 'no-store' })
      .then(setOptions)
      .catch(() => undefined);
    fetchMembers().then(setMembers).catch(() => undefined);
  }, [draft.audience, canBuild]);

  const useSaved = draft.leadSource === 'saved' || !canBuild;
  const leadDefinition = useSaved ? saved.find((s) => s.id === draft.savedId)?.definition ?? null : draft.definition;
  const audienceBody = () =>
    draft.audience === 'app_users' ? { audience: 'app_users', app_filter: draft.appFilter } : { definition: leadDefinition ?? EMPTY_DEFINITION };
  const filter = () => (draft.audience === 'app_users' ? draft.appFilter : useSaved ? { saved_filter_id: draft.savedId } : { definition: draft.definition });
  const sendAtIso = draft.mode === 'once' && draft.when === 'later' && draft.sendAt ? new Date(draft.sendAt).toISOString() : null;
  const valid = !!draft.name.trim() && emailReady(draft.email) && (draft.audience === 'app_users' || !useSaved || !!draft.savedId) && (draft.mode === 'new' || draft.when === 'now' || !!draft.sendAt);

  const check = async () => {
    setBusy('check');
    try {
      setPreview(await api<Preview>('/api/email/campaigns/preview', { method: 'POST', body: JSON.stringify({ ...audienceBody(), ...emailPayload(draft.email), tz: tz() }) }));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const save = async (start: boolean) => {
    if (start && draft.mode === 'once' && draft.when === 'now' && !window.confirm(t('confirmNow', { count: preview?.sending ?? 0 }))) return;
    setBusy(start ? 'start' : 'save');
    try {
      const body = { name: draft.name, audience: draft.audience, filter: filter(), ...emailPayload(draft.email), mode: draft.mode, send_at: sendAtIso, tz: tz() };
      if (draft.id) {
        await api(`/api/email/automations/${draft.id}`, { method: 'PATCH', body: JSON.stringify(body) });
        if (start) await api(`/api/email/automations/${draft.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
      } else {
        await api('/api/email/automations', { method: 'POST', body: JSON.stringify({ ...body, start }) });
      }
      toast.success(start ? t('turnedOn') : t('savedDraft'));
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? t('editTitle') : t('newTitle')}</DialogTitle>
          <DialogDescription>{t('editorDesc')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">{t('name')}</span>
            <Input value={draft.name} maxLength={100} placeholder={t('namePh')} onChange={(e) => set({ name: e.target.value })} />
          </label>

          <section className="space-y-2">
            <p className="text-sm font-medium">{t('who')}</p>
            <div className="flex gap-2">
              {(['app_users', 'leads'] as Audience[]).map((a) => (
                <Button key={a} type="button" size="sm" variant={draft.audience === a ? 'default' : 'outline'} onClick={() => set({ audience: a, appFilter: a === 'app_users' && !Object.keys(draft.appFilter).length ? { signed_within: 7 } : draft.appFilter })}>
                  {t(`audience.${a}`)}
                </Button>
              ))}
            </div>
            {draft.audience === 'app_users' ? (
              <AppUserFilterFields value={draft.appFilter} onChange={(f) => set({ appFilter: f })} />
            ) : (
              <div className="space-y-2">
                {canBuild && (
                  <div className="flex gap-3 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input type="radio" checked={draft.leadSource === 'build'} onChange={() => set({ leadSource: 'build' })} /> {t('buildFilter')}
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="radio" checked={draft.leadSource === 'saved'} onChange={() => set({ leadSource: 'saved' })} /> {t('useSaved')}
                    </label>
                  </div>
                )}
                {useSaved ? (
                  <select className={sel} value={draft.savedId} onChange={(e) => set({ savedId: e.target.value })} aria-label={t('useSaved')}>
                    <option value="">{saved.length ? t('pickSaved') : t('noSaved')}</option>
                    {saved.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                ) : options ? (
                  <FilterBuilder value={draft.definition} onChange={(d) => set({ definition: d })} options={options} members={members} me={user?.id ?? null} />
                ) : (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                )}
                <p className="text-xs text-muted-foreground">{t('leadsHint')}</p>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <p className="text-sm font-medium">{t('message')}</p>
            <EmailComposer value={draft.email} onChange={(e) => set({ email: e })} />
          </section>

          <section className="space-y-2">
            <p className="text-sm font-medium">{t('when')}</p>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" checked={draft.mode === 'new'} onChange={() => set({ mode: 'new' })} />
              <span>
                {t('modeNew')}
                <span className="block text-xs text-muted-foreground">{t('modeNewHint')}</span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" checked={draft.mode === 'once'} onChange={() => set({ mode: 'once' })} />
              <span>
                {t('modeOnce')}
                <span className="block text-xs text-muted-foreground">{t('modeOnceHint')}</span>
              </span>
            </label>
            {draft.mode === 'once' && (
              <div className="ml-6 flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-1.5">
                  <input type="radio" checked={draft.when === 'now'} onChange={() => set({ when: 'now' })} /> {t('whenNow')}
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="radio" checked={draft.when === 'later'} onChange={() => set({ when: 'later' })} /> {t('whenLater')}
                </label>
                {draft.when === 'later' && <input type="datetime-local" className={cn(sel, 'w-auto')} value={draft.sendAt} onChange={(e) => set({ sendAt: e.target.value })} />}
              </div>
            )}
            <p className="text-xs text-muted-foreground">{t('limitsHint')}</p>
          </section>

          {preview && (
            <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-sm">
              {!preview.emailReady && <p className="text-amber-700 dark:text-amber-400">{tb('notSetUp')}</p>}
              <p className="font-medium">{t('matchNow', { count: preview.sending, total: preview.total })}</p>
              {(Object.entries(preview.skipped) as [SkipReason, number][])
                .filter(([, n]) => n > 0)
                .map(([k, n]) => (
                  <p key={k} className="text-xs text-muted-foreground">
                    {tb(`skip.${k}`, { count: n })}
                  </p>
                ))}
              {preview.samples[0] && (
                <div className="rounded border border-border bg-background p-2">
                  <p className="text-xs text-muted-foreground">{tb('to', { to: preview.samples[0].name ? `${preview.samples[0].name} <${preview.samples[0].to}>` : preview.samples[0].to })}</p>
                  <p className="font-medium">{preview.samples[0].subject}</p>
                  <p className="line-clamp-6 whitespace-pre-wrap text-xs">{preview.samples[0].body}</p>
                </div>
              )}
              {draft.mode === 'new' && <p className="text-xs text-muted-foreground">{t('matchNewHint')}</p>}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy !== null || !emailReady(draft.email)} onClick={() => void check()}>
            {busy === 'check' && <Loader2 className="size-4 animate-spin" />} {t('checkWho')}
          </Button>
          <Button variant="outline" disabled={busy !== null || !valid} onClick={() => void save(false)}>
            {busy === 'save' && <Loader2 className="size-4 animate-spin" />} {t('saveDraft')}
          </Button>
          <Button disabled={busy !== null || !valid || !preview} title={!preview ? t('checkFirst') : undefined} onClick={() => void save(true)}>
            {busy === 'start' && <Loader2 className="size-4 animate-spin" />} {t('saveAndStart')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
