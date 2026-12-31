'use client';

import { DuplicateNotice } from '@/components/duplicates/duplicate-notice';
import { useEffect, useState } from 'react';
import { useStageReasonPrompt } from './stage-reason';
import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { ArrowRightLeft, Briefcase, Hand, Loader2, Mail, MessageCircle, Repeat, Save, StickyNote, Trash2, Headset } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { AppUserCard } from '@/components/app-users/app-user-card';
import { CallButton } from '@/components/calling/call-button';
import { EmailButton } from '@/components/email/email-button';
import { CALL_LOGGED_EVENT } from '@/lib/calls/pending';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { getDateLocale } from '@/i18n/date-locale';
import { leadLabel } from '@/lib/leads/core';
import { CustomerNotes } from '@/components/customer/customer-notes';
import { LeadTasks } from '@/components/tasks/lead-tasks';
import { CustomerBriefing } from '@/components/customer/customer-briefing';
import { customerChanged } from '@/components/customer/use-customer';
import { ConvertLeadDialog } from './convert-lead-dialog';
import { usePermissions } from '@/hooks/use-permissions';
import { AppActivity } from './app-activity';
import { SELECT, api, memberName, toLocalInput, type Lead, type Member, type StageWithCount } from './shared';

interface LeadEvent {
  id: string;
  user_id: string | null;
  kind: 'created' | 'stage' | 'owner' | 'note' | 'converted' | 'repeat' | 'edited' | 'call';
  from_value: string | null;
  to_value: string | null;
  body: string | null;
  /** CC3: why a stage move happened. */
  reason?: string | null;
  reason_note?: string | null;
  created_at: string;
}

interface Detail {
  lead: Lead;
  events: LeadEvent[];
  contact: { id: string; name: string | null; phone: string; email: string | null } | null;
  deal: { id: string; title: string; status: string; stage: { name: string } | null } | null;
  conversations: { id: string; channel: string | null }[];
}

export function LeadDrawer({
  leadId,
  stages,
  members,
  onClose,
  onChanged,
}: {
  leadId: string | null;
  stages: StageWithCount[];
  members: Member[];
  onClose: () => void;
  onChanged: (lead: Lead | null) => void;
}) {
  return (
    <Sheet open={!!leadId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {leadId ? <Body key={leadId} id={leadId} stages={stages} members={members} onChanged={onChanged} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({ id, stages, members, onChanged, onClose }: { id: string; stages: StageWithCount[]; members: Member[]; onChanged: (l: Lead | null) => void; onClose: () => void }) {
  const t = useTranslations('Leads');
  const tc = useTranslations('Customer');
  const dateLocale = getDateLocale(useLocale());
  const { user } = useAuth();
  const me = user?.id ?? null;
  const canWrite = useCan('send-messages');
  const isAdmin = useCan('edit-settings');
  const { can } = usePermissions();
  const canAssign = isAdmin || (canWrite && can('leads.assign'));
  const [d, setD] = useState<Detail | null>(null);
  const { ask: askReason, dialog: reasonDialog } = useStageReasonPrompt();
  const [form, setForm] = useState({ name: '', phone: '', secondary_phone: '', email: '', company: '', value: '', app_user_id: '' });
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);

  const load = () =>
    api<Detail>(`/api/leads/${id}`)
      .then((x) => {
        setD(x);
        setForm({ name: x.lead.name ?? '', phone: x.lead.phone ?? '', secondary_phone: x.lead.secondary_phone ?? '', email: x.lead.email ?? '', company: x.lead.company ?? '', value: x.lead.value?.toString() ?? '', app_user_id: x.lead.app_user_id ?? '' });
      })
      .catch((err: Error) => toast.error(err.message));

  useEffect(() => {
    void load();
    // The after-call card logged a call on this lead: show it.
    const onLogged = (ev: Event) => {
      if ((ev as CustomEvent<{ leadId: string | null }>).detail?.leadId === id) void load();
    };
    window.addEventListener(CALL_LOGGED_EVENT, onLogged);
    return () => window.removeEventListener(CALL_LOGGED_EVENT, onLogged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!d) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  const { lead } = d;
  const canEdit = canWrite && (canAssign || !lead.owner_id || lead.owner_id === me);

  const patch = async (body: Record<string, unknown>, key = 'save') => {
    setBusy(key);
    try {
      const r = await api<{ lead: Lead }>(`/api/leads/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      onChanged(r.lead);
      if (r.lead.contact_id) customerChanged(r.lead.contact_id);
      await load();
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  // CC3: ask why before moving the lead.
  const moveTo = async (stageId: string) => {
    const why = await askReason(stageId, stages.find((s) => s.id === stageId)?.name ?? '');
    if (why) await patch({ stage_id: stageId, ...why }, 'stage');
  };

  const claim = async () => {
    setBusy('claim');
    try {
      const r = await api<{ lead: Lead }>(`/api/leads/${id}/claim`, { method: 'POST' });
      onChanged(r.lead);
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const addNote = async () => {
    if (!note.trim()) return;
    setBusy('note');
    try {
      await api(`/api/leads/${id}/notes`, { method: 'POST', body: JSON.stringify({ body: note }) });
      setNote('');
      await load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(t('deleteConfirm'))) return;
    try {
      await api(`/api/leads/${id}`, { method: 'DELETE' });
      onChanged(null);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const stageName = (sid: string | null) => stages.find((s) => s.id === sid)?.name ?? t('removedStage');
  const who = (uid: string | null) => (uid ? (uid === me ? t('you') : memberName(members, uid) ?? t('teammate')) : t('system'));
  const eventText = (e: LeadEvent): string => {
    switch (e.kind) {
      case 'created':
        return t('evCreated', { source: t(`sources.${(e.to_value ?? 'manual') as 'manual'}`) });
      case 'stage':
        return t('evStage', { from: stageName(e.from_value), to: stageName(e.to_value) });
      case 'owner': {
        const base = e.to_value ? t('evOwner', { name: who(e.to_value) }) : t('evReleased');
        // CC9: how it happened, for bulk sharing and pull-backs.
        const how = e.body && ['shared_manual', 'shared_even', 'shared_balance', 'shared_ai', 'pulled_back'].includes(e.body) ? t(`evHow.${e.body as 'shared_even'}`) : null;
        return how ? `${base} (${how})` : base;
      }
      case 'converted':
        return t('evConverted');
      case 'repeat':
        return t('evRepeat', { source: t(`sources.${(e.to_value ?? 'manual') as 'manual'}`) });
      case 'edited':
        return e.body?.startsWith('merged:') ? t('evMerged', { name: e.body.slice(7) }) : t('evEdited');
      default:
        return '';
    }
  };

  const dirty =
    form.name !== (lead.name ?? '') ||
    form.phone !== (lead.phone ?? '') ||
    form.secondary_phone !== (lead.secondary_phone ?? '') ||
    form.email !== (lead.email ?? '') ||
    form.company !== (lead.company ?? '') ||
    form.value !== (lead.value?.toString() ?? '') ||
    form.app_user_id !== (lead.app_user_id ?? '');
  const conv = d.conversations[0];

  return (
    <div className="flex flex-col gap-4 p-4">
      {reasonDialog}
      <SheetHeader className="p-0">
        <SheetTitle className="pr-8 text-lg">{leadLabel(lead)}</SheetTitle>
        <p className="text-xs text-muted-foreground">
          {t(`sources.${lead.source}`)}
          {lead.source_detail ? ` · ${lead.source_detail}` : ''} · {formatDistanceToNow(new Date(lead.created_at), { addSuffix: true, locale: dateLocale })}
        </p>
      </SheetHeader>

      <DuplicateNotice leadId={lead.id} />

      <div className="flex flex-wrap gap-2">
        {d.contact && lead.phone && <CallButton contactId={d.contact.id} phone={d.contact.phone} conversationId={conv?.id ?? null} leadId={lead.id} variant="label" />}
        <Link href={`/leads/${lead.id}/call`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          <Headset className="size-4" /> {t('callScreen')}
        </Link>
        {d.contact && <EmailButton contactId={d.contact.id} email={d.contact.email || lead.email} name={d.contact.name ?? lead.name} leadId={lead.id} />}
        {conv && (
          <Link href={`/inbox?c=${conv.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted">
            <MessageCircle className="size-4" /> {t('openChat')}
          </Link>
        )}
        {lead.email && (
          <a href={`mailto:${lead.email}`} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted">
            <Mail className="size-4" /> {t('email')}
          </a>
        )}
      </div>

      {/* The sign-up behind this lead (Mixpanel or your database). */}
      <AppUserCard key={lead.id} leadId={lead.id} />

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label className="text-xs">{t('stage')}</Label>
          <select className={`${SELECT} w-full`} value={lead.stage_id} disabled={!canEdit || busy !== null} onChange={(e) => void moveTo(e.target.value)}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">{t('owner')}</Label>
          {canAssign ? (
            <select className={`${SELECT} w-full`} value={lead.owner_id ?? ''} disabled={busy !== null} onChange={(e) => void patch({ owner_id: e.target.value || null }, 'owner')}>
              <option value="">{t('unassigned')}</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.user_id === me ? t('you') : m.full_name || t('teammate')}
                </option>
              ))}
            </select>
          ) : lead.owner_id ? (
            <div className="flex h-9 items-center justify-between gap-2 text-sm">
              <span className="truncate">{who(lead.owner_id)}</span>
              {lead.owner_id === me && (
                <Button variant="ghost" size="sm" onClick={() => void patch({ owner_id: null }, 'owner')}>
                  {t('release')}
                </Button>
              )}
            </div>
          ) : (
            <Button variant="outline" size="sm" className="h-9 w-full" disabled={!canWrite || busy !== null} onClick={() => void claim()}>
              <Hand className="size-4" /> {t('claim')}
            </Button>
          )}
        </div>
        <div className="col-span-2 space-y-1">
          <Label className="text-xs">{t('followUp')}</Label>
          <div className="flex gap-2">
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
            {lead.follow_up_at && canEdit && (
              <Button variant="ghost" size="sm" onClick={() => void patch({ follow_up_at: null }, 'follow')}>
                {t('clear')}
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-border p-3">
        <div className="grid grid-cols-2 gap-2">
          {(['name', 'company', 'phone', 'email'] as const).map((k) => (
            <div key={k} className="space-y-1">
              <Label className="text-xs">{t(`field_${k}`)}</Label>
              <Input value={form[k]} disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
            </div>
          ))}
          <div className="space-y-1">
            <Label className="text-xs">{t('field_secondary_phone')}</Label>
            <Input value={form.secondary_phone} maxLength={40} disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, secondary_phone: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('field_value')}</Label>
            <Input inputMode="decimal" value={form.value} disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, value: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t('field_app_user_id')}</Label>
            <Input value={form.app_user_id} maxLength={200} disabled={!canEdit} onChange={(e) => setForm((f) => ({ ...f, app_user_id: e.target.value }))} />
          </div>
        </div>
        {canEdit && dirty && (
          <Button size="sm" disabled={busy !== null} onClick={() => void patch({ ...form, value: form.value === '' ? null : form.value })}>
            {busy === 'save' ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {t('saveChanges')}
          </Button>
        )}
      </div>

      {Object.keys(lead.answers ?? {}).length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-border p-3">
          <p className="text-xs font-medium text-muted-foreground">{t('answers')}</p>
          {Object.entries(lead.answers).map(([q, a]) => (
            <div key={q} className="text-sm">
              <p className="text-xs text-muted-foreground">{q}</p>
              <p className="whitespace-pre-wrap text-foreground">{a}</p>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {d.deal ? (
          <Link href="/pipelines" className="inline-flex items-center gap-1.5 text-sm text-primary">
            <Briefcase className="size-4" /> {t('dealLink', { title: d.deal.title })}
          </Link>
        ) : (
          canEdit && (
            <Button variant="outline" size="sm" onClick={() => setConverting(true)}>
              <ArrowRightLeft className="size-4" /> {t('convert')}
            </Button>
          )
        )}
        {isAdmin && (
          <Button variant="ghost" size="sm" className="ml-auto text-destructive" onClick={() => void remove()}>
            <Trash2 className="size-4" /> {t('delete')}
          </Button>
        )}
      </div>

      <LeadTasks leadId={lead.id} contactId={lead.contact_id} label={leadLabel(lead)} members={members} me={me} canWrite={canWrite} onChanged={() => void load()} />

      <AppActivity leadId={lead.id} />

      {lead.contact_id && (
        <div className="space-y-2">
          <CustomerBriefing contactId={lead.contact_id} />
          <p className="text-sm font-medium text-foreground">{tc('notesTitle')}</p>
          <CustomerNotes contactId={lead.contact_id} leadId={lead.id} hideSources={['call']} />
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">{t('activity')}</p>
        {canWrite && !lead.contact_id && (
          <div className="space-y-2">
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('notePlaceholder')} rows={2} maxLength={5000} />
            <Button size="sm" variant="outline" disabled={!note.trim() || busy !== null} onClick={() => void addNote()}>
              {busy === 'note' ? <Loader2 className="size-4 animate-spin" /> : <StickyNote className="size-4" />} {t('addNote')}
            </Button>
          </div>
        )}
        <ul className="space-y-2">
          {d.events.filter((e) => !(lead.contact_id && e.kind === 'note')).map((e) => (
            <li key={e.id} className="flex gap-2 text-sm">
              <span className="mt-1 shrink-0 text-muted-foreground">{e.kind === 'note' ? <StickyNote className="size-3.5" /> : e.kind === 'repeat' ? <Repeat className="size-3.5" /> : <span className="block size-1.5 translate-y-1 rounded-full bg-muted-foreground" />}</span>
              <div className="min-w-0 flex-1">
                {e.kind === 'note' || e.kind === 'call' ? <p className="whitespace-pre-wrap text-foreground">{e.body}</p> : <p className="text-foreground">{eventText(e)}</p>}
                {e.kind === 'repeat' && e.body && <p className="text-xs text-muted-foreground">{e.body}</p>}
                {e.kind === 'stage' && (e.reason || e.reason_note) && (
                  <p className="text-xs text-muted-foreground">
                    {e.reason ? <span className="font-medium text-foreground/80">{e.reason}</span> : null}
                    {e.reason && e.reason_note ? ' — ' : ''}
                    {e.reason_note}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {who(e.user_id)} · {formatDistanceToNow(new Date(e.created_at), { addSuffix: true, locale: dateLocale })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <ConvertLeadDialog
        open={converting}
        lead={lead}
        onClose={() => setConverting(false)}
        onDone={() => {
          setConverting(false);
          void load();
          onChanged(null);
        }}
      />
    </div>
  );
}
