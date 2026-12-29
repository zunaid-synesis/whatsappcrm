'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Building2, ChevronRight, Loader2, Mail, Phone, PlayCircle, SkipForward, Square } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format } from 'date-fns';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CallButton } from '@/components/calling/call-button';
import { CustomerBriefing } from '@/components/customer/customer-briefing';
import { CustomerNotes } from '@/components/customer/customer-notes';
import { CustomerTimeline } from '@/components/customer/customer-timeline';
import { customerChanged } from '@/components/customer/use-customer';
import { AppActivity } from '@/components/leads/app-activity';
import { loadQueue, saveQueue, type Queue, type QueueItem } from '@/components/leads/call-queue';
import { SELECT, api, fetchMembers, fetchStages, memberName, toLocalInput, type Lead, type Member, type StageWithCount } from '@/components/leads/shared';
import { useStageReasonPrompt } from '@/components/leads/stage-reason';
import { LeadTasks } from '@/components/tasks/lead-tasks';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { usePermissions } from '@/hooks/use-permissions';
import { getDateLocale } from '@/i18n/date-locale';
import { CALL_LOGGED_EVENT } from '@/lib/calls/pending';
import { leadLabel } from '@/lib/leads/core';
import { firstName, type ScriptValues } from '@/lib/scripts/core';
import { cn } from '@/lib/utils';
import { ScriptPanel } from './script-panel';

interface Detail {
  lead: Lead;
  contact: { id: string; name: string | null; phone: string; email: string | null } | null;
}

interface CallRow {
  id: string;
  user_id: string | null;
  outcome: string | null;
  outcome_label: string | null;
  connected: boolean | null;
  note: string | null;
  started_at: string;
  logged_at: string | null;
  direction: string | null;
  duration_seconds: number | null;
  recording_url: string | null;
}

type Tab = 'calls' | 'activity' | 'tasks' | 'notes';
const TABS: Tab[] = ['calls', 'activity', 'tasks', 'notes'];
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const callable = (l: Lead) => !!(l.phone && l.contact_id && !l.deal_id);
const toItem = (l: Lead): QueueItem => ({ id: l.id, contact_id: l.contact_id as string, name: l.name, phone: l.phone as string, company: l.company });

function duration(s: number | null): string | null {
  if (!s || s <= 0) return null;
  const m = Math.floor(s / 60);
  return m ? `${m}:${String(s % 60).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`;
}

/** CC5: one screen per lead for calling it. */
export function CallScreen({ leadId }: { leadId: string }) {
  const t = useTranslations('CallScreen');
  const tl = useTranslations('Leads');
  const router = useRouter();
  const dateLocale = getDateLocale(useLocale());
  const { user, profile, account } = useAuth();
  const me = user?.id ?? null;
  const canWrite = useCan('send-messages');
  const isAdmin = useCan('edit-settings');
  const { can } = usePermissions();
  const canAssign = isAdmin || (canWrite && can('leads.assign'));
  const hearsRecordings = isAdmin || can('calls.qa');
  const { ask: askReason, dialog: reasonDialog } = useStageReasonPrompt();

  const [d, setD] = useState<Detail | null>(null);
  const [missing, setMissing] = useState(false);
  const [stages, setStages] = useState<StageWithCount[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [calls, setCalls] = useState<CallRow[] | null>(null);
  const [tab, setTab] = useState<Tab>('calls');
  const [queue, setQueueState] = useState<Queue | null>(null);
  const [justLogged, setJustLogged] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');

  const load = useCallback(
    () =>
      api<Detail>(`/api/leads/${leadId}`, { cache: 'no-store' })
        .then(setD)
        .catch((err: Error & { status?: number }) => (err.status === 404 ? setMissing(true) : toast.error(err.message))),
    [leadId],
  );
  const loadCalls = useCallback(
    () =>
      api<{ calls: CallRow[] }>(`/api/calls?lead_id=${leadId}`, { cache: 'no-store' })
        .then((x) => setCalls(x.calls))
        .catch(() => setCalls([])),
    [leadId],
  );

  useEffect(() => {
    void load();
    void loadCalls();
    fetchStages().then(setStages).catch(() => undefined);
    fetchMembers().then(setMembers).catch(() => undefined);
    setQueueState(loadQueue());
  }, [load, loadCalls]);

  // The after-call card logged a call for this lead: refresh and offer the next one.
  useEffect(() => {
    const onLogged = (e: Event) => {
      if ((e as CustomEvent<{ leadId: string | null }>).detail?.leadId !== leadId) return;
      setJustLogged(true);
      void load();
      void loadCalls();
    };
    window.addEventListener(CALL_LOGGED_EVENT, onLogged);
    return () => window.removeEventListener(CALL_LOGGED_EVENT, onLogged);
  }, [leadId, load, loadCalls]);

  const lead = d?.lead ?? null;
  const canEdit = !!lead && canWrite && (canAssign || !lead.owner_id || lead.owner_id === me);
  const stage = stages.find((s) => s.id === lead?.stage_id) ?? null;

  const values: ScriptValues = useMemo(
    () => ({
      first_name: firstName(lead?.name ?? d?.contact?.name),
      name: lead?.name ?? d?.contact?.name ?? null,
      company: lead?.company ?? null,
      phone: lead?.phone ?? null,
      email: lead?.email ?? null,
      stage: stage?.name ?? null,
      source_detail: lead?.source_detail ?? null,
      agent_name: profile?.full_name ?? null,
      agent_first_name: firstName(profile?.full_name),
      workspace: account?.name ?? null,
    }),
    [lead, d?.contact?.name, stage, profile?.full_name, account?.name],
  );
  const scriptLead = useMemo(() => ({ stage_id: lead?.stage_id ?? null, source: lead?.source ?? 'manual', source_detail: lead?.source_detail ?? null }), [lead?.stage_id, lead?.source, lead?.source_detail]);

  const patch = async (body: Record<string, unknown>, key: string) => {
    setBusy(key);
    try {
      const r = await api<{ lead: Lead }>(`/api/leads/${leadId}`, { method: 'PATCH', body: JSON.stringify(body) });
      if (r.lead.contact_id) customerChanged(r.lead.contact_id);
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const moveTo = async (stageId: string) => {
    const why = await askReason(stageId, stages.find((s) => s.id === stageId)?.name ?? '');
    if (why) await patch({ stage_id: stageId, ...why }, 'stage');
  };
  const addNote = async () => {
    if (!note.trim()) return;
    setBusy('note');
    try {
      await api(`/api/leads/${leadId}/notes`, { method: 'POST', body: JSON.stringify({ body: note }) });
      setNote('');
      toast.success(t('noteSaved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // Working through a list.
  const inQueue = queue ? queue.items.findIndex((x) => x.id === leadId) : -1;
  const goTo = (q: Queue | null) => {
    saveQueue(q);
    setQueueState(q);
    if (q) router.push(`/leads/${q.items[q.index].id}/call`);
  };
  const next = () => {
    if (!queue || inQueue < 0) return;
    if (inQueue + 1 >= queue.items.length) {
      toast.success(t('listDone', { count: queue.items.length }));
      goTo(null);
    } else goTo({ ...queue, index: inQueue + 1 });
  };
  const startMyFollowUps = async () => {
    setBusy('queue');
    try {
      const { leads } = await api<{ leads: Lead[] }>(`/api/leads?owner=me&follow=today&board=1&tz=${encodeURIComponent(tz())}`);
      const items = leads.filter((l) => callable(l) && l.id !== leadId).map(toItem);
      if (!items.length) toast.info(t('noFollowUpsDue'));
      else goTo({ items, index: 0 });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (missing)
    return (
      <div className="mx-auto max-w-md p-8 text-center text-sm text-muted-foreground">
        <p>{t('notFound')}</p>
        <Link href="/leads" className="mt-2 inline-block text-primary hover:underline">
          {t('backToLeads')}
        </Link>
      </div>
    );
  if (!lead)
    return (
      <div className="flex h-60 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );

  const who = (uid: string | null) => (uid ? (uid === me ? tl('you') : memberName(members, uid) ?? tl('teammate')) : '—');

  return (
    <div className="flex w-full flex-col gap-3 p-3 lg:h-[calc(100dvh-4rem)] lg:p-4">
      {reasonDialog}
      {/* Top bar: back, list position, next lead */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => router.push(`/leads?lead=${leadId}`)}>
          <ArrowLeft className="size-4" /> {t('backToLead')}
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {queue && inQueue >= 0 ? (
            <>
              <span className="text-xs text-muted-foreground">{t('listPosition', { n: inQueue + 1, total: queue.items.length })}</span>
              <Button variant="ghost" size="sm" onClick={() => goTo(null)}>
                <Square className="size-4" /> {t('stopList')}
              </Button>
              <Button size="sm" variant={justLogged ? 'default' : 'outline'} onClick={next}>
                {justLogged ? <ChevronRight className="size-4" /> : <SkipForward className="size-4" />} {justLogged ? t('nextLead') : t('skipLead')}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" disabled={busy === 'queue'} onClick={() => void startMyFollowUps()}>
              {busy === 'queue' ? <Loader2 className="size-4 animate-spin" /> : <PlayCircle className="size-4" />} {t('callMyFollowUps')}
            </Button>
          )}
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[18rem_minmax(0,1fr)_24rem]">
        {/* Client */}
        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-4">
          <div>
            <h1 className="text-lg font-semibold leading-tight">{leadLabel(lead)}</h1>
            {lead.company && (
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
                <Building2 className="size-3.5" /> {lead.company}
              </p>
            )}
          </div>
          <div className="space-y-1 text-sm">
            {lead.phone && (
              <p className="flex items-center gap-1.5">
                <Phone className="size-3.5 text-muted-foreground" /> <span className="font-mono">{lead.phone}</span>
              </p>
            )}
            {lead.email && (
              <p className="flex items-center gap-1.5 truncate">
                <Mail className="size-3.5 shrink-0 text-muted-foreground" /> <span className="truncate">{lead.email}</span>
              </p>
            )}
          </div>
          {lead.contact_id && lead.phone ? (
            <CallButton key={lead.id} contactId={lead.contact_id} phone={lead.phone} leadId={lead.id} variant="label" className="h-11 w-full bg-primary text-base text-primary-foreground hover:bg-primary/90" />
          ) : (
            <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{lead.phone ? t('noContactYet') : t('noPhone')}</p>
          )}
          {justLogged && <p className="rounded-md bg-status-good/10 px-3 py-2 text-xs text-status-good">{t('callLogged')}</p>}

          <div className="space-y-1">
            <Label className="text-xs">{t('stage')}</Label>
            <select className={cn(SELECT, 'w-full')} value={lead.stage_id ?? ''} disabled={!canEdit || busy === 'stage'} onChange={(e) => void moveTo(e.target.value)}>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('followUp')}</Label>
            <Input
              type="datetime-local"
              disabled={!canEdit}
              defaultValue={toLocalInput(lead.follow_up_at)}
              key={lead.follow_up_at ?? 'none'}
              onBlur={(e) => {
                const v = e.target.value;
                const iso = v ? new Date(v).toISOString() : null;
                if (iso !== (lead.follow_up_at ? new Date(lead.follow_up_at).toISOString() : null)) void patch({ follow_up_at: iso }, 'follow');
              }}
            />
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">{t('owner')}</dt>
            <dd className="truncate">{who(lead.owner_id)}</dd>
            <dt className="text-muted-foreground">{t('source')}</dt>
            <dd className="truncate">
              {tl(`sources.${lead.source as 'manual'}`)}
              {lead.source_detail ? ` · ${lead.source_detail}` : ''}
            </dd>
            <dt className="text-muted-foreground">{t('since')}</dt>
            <dd>{format(new Date(lead.created_at), 'PP', { locale: dateLocale })}</dd>
          </dl>
          {Object.keys(lead.answers ?? {}).length > 0 && (
            <div className="space-y-1 border-t border-border pt-2">
              <p className="text-xs font-medium text-muted-foreground">{t('answers')}</p>
              {Object.entries(lead.answers).map(([q, a]) => (
                <div key={q} className="text-xs">
                  <p className="text-muted-foreground">{q}</p>
                  <p className="whitespace-pre-wrap">{a}</p>
                </div>
              ))}
            </div>
          )}
          {lead.contact_id && <CustomerBriefing contactId={lead.contact_id} compact />}
        </aside>

        {/* Script */}
        <ScriptPanel lead={scriptLead} values={values} />

        {/* Calls, activity, tasks, notes */}
        <section className="flex min-h-0 flex-col rounded-xl border border-border bg-card">
          <div role="tablist" className="flex border-b border-border px-2">
            {TABS.map((x) => (
              <button
                key={x}
                role="tab"
                aria-selected={tab === x}
                onClick={() => setTab(x)}
                className={cn('-mb-px border-b-2 px-3 py-2.5 text-sm font-medium', tab === x ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
              >
                {t(`tab_${x}`)}
                {x === 'calls' && calls && calls.length > 0 && <span className="ml-1 text-xs text-muted-foreground">{calls.length}</span>}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {tab === 'calls' &&
              (calls === null ? (
                <Loader2 className="mx-auto my-6 size-5 animate-spin text-muted-foreground" />
              ) : calls.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{t('noCalls')}</p>
              ) : (
                <ul className="divide-y divide-border">
                  {calls.map((c) => (
                    <li key={c.id} className="space-y-0.5 py-2.5 text-sm">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className={cn('font-medium', c.connected === false && 'text-muted-foreground')}>{c.outcome_label ?? (c.logged_at ? t('noOutcome') : t('notLogged'))}</span>
                        {duration(c.duration_seconds) && <span className="text-xs text-muted-foreground">{duration(c.duration_seconds)}</span>}
                        {c.direction === 'inbound' && <span className="text-xs text-muted-foreground">{t('inbound')}</span>}
                        <span className="ml-auto text-xs text-muted-foreground">{format(new Date(c.started_at), 'PP p', { locale: dateLocale })}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">{who(c.user_id)}</p>
                      {c.note && <p className="whitespace-pre-wrap text-sm">{c.note}</p>}
                      {c.recording_url && (hearsRecordings || c.user_id === me) && (
                        <a href={c.recording_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                          <PlayCircle className="size-3.5" /> {t('recording')}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              ))}
            {tab === 'activity' && (
              <div className="space-y-3">
                <AppActivity leadId={lead.id} />
                {lead.contact_id ? <CustomerTimeline contactId={lead.contact_id} onOpenConversation={(id) => router.push(`/inbox?c=${id}`)} /> : <p className="text-sm text-muted-foreground">{t('noContactYet')}</p>}
              </div>
            )}
            {tab === 'tasks' && <LeadTasks leadId={lead.id} contactId={lead.contact_id} label={leadLabel(lead)} members={members} me={me} canWrite={canWrite} onChanged={() => void load()} />}
            {tab === 'notes' &&
              (lead.contact_id ? (
                <CustomerNotes contactId={lead.contact_id} leadId={lead.id} hideSources={['call']} />
              ) : (
                <div className="space-y-2">
                  <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('notePlaceholder')} disabled={!canWrite} />
                  <Button size="sm" disabled={!canWrite || !note.trim() || busy === 'note'} onClick={() => void addNote()}>
                    {t('saveNote')}
                  </Button>
                </div>
              ))}
          </div>
        </section>
      </div>
    </div>
  );
}
