'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlarmClock, ChevronDown, ChevronRight, ExternalLink, Loader2, Plus, Target, UserRound } from 'lucide-react';
import { format, isPast } from 'date-fns';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { canSendMessages } from '@/lib/auth/roles';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import type { Lead } from '@/lib/leads/core';
import { api, memberName } from '@/components/leads/shared';
import { customerChanged, useCustomer, useMembers } from './use-customer';

/**
 * The lead behind a chat: stage (changeable), where it came from, owner,
 * next follow-up and form answers. Offers "Add as lead" when there is none.
 */
export function LeadCard({ contact }: { contact: { id: string; name?: string | null; phone?: string | null; email?: string | null; company?: string | null } }) {
  const t = useTranslations('Customer.lead');
  const tl = useTranslations('Leads');
  const dateLocale = getDateLocale(useLocale());
  const { accountRole, user } = useAuth();
  const canWrite = accountRole ? canSendMessages(accountRole) : false;
  const members = useMembers();
  const { data } = useCustomer(contact.id);
  const [busy, setBusy] = useState(false);
  const [showAnswers, setShowAnswers] = useState(false);

  if (!data) return null;
  const lead = data.lead;

  const setStage = async (l: Lead, stageId: string) => {
    setBusy(true);
    try {
      await api(`/api/leads/${l.id}`, { method: 'PATCH', body: JSON.stringify({ stage_id: stageId }) });
      customerChanged(contact.id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addLead = async () => {
    setBusy(true);
    try {
      await api('/api/leads', {
        method: 'POST',
        body: JSON.stringify({ name: contact.name ?? null, phone: contact.phone ?? null, email: contact.email ?? null, company: contact.company ?? null, owner: 'me' }),
      });
      toast.success(t('added'));
      customerChanged(contact.id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!lead) {
    if (!canWrite || (!contact.phone && !contact.email)) return null;
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Target className="size-3.5" /> {t('notLead')}
        </span>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void addLead()}>
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />} {t('add')}
        </Button>
      </div>
    );
  }

  const stage = data.stages.find((s) => s.id === lead.stage_id);
  const answers = Object.entries(lead.answers ?? {});
  const owner = lead.owner_id === user?.id ? tl('you') : (memberName(members, lead.owner_id) ?? (lead.owner_id ? tl('teammate') : tl('unassigned')));
  const due = lead.follow_up_at ? new Date(lead.follow_up_at) : null;

  return (
    <div className="space-y-2 rounded-lg border border-border p-3" style={stage ? { borderLeft: `3px solid ${stage.color}` } : undefined}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
          <Target className="size-3" /> {t('title')}
          {data.leadCount > 1 && <span className="normal-case tracking-normal">({t('count', { count: data.leadCount })})</span>}
        </span>
        <Link href={`/leads?lead=${lead.id}`} className="flex items-center gap-1 text-xs text-primary hover:underline">
          {t('open')} <ExternalLink className="size-3" />
        </Link>
      </div>
      <select
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
        value={lead.stage_id}
        disabled={!canWrite || busy}
        onChange={(e) => void setStage(lead, e.target.value)}
        aria-label={tl('stage')}
        style={stage ? { color: stage.color } : undefined}
      >
        {data.stages.map((s) => (
          <option key={s.id} value={s.id} style={{ color: s.color }}>
            {s.name}
          </option>
        ))}
      </select>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs">
        <dt className="text-muted-foreground">{tl('source')}</dt>
        <dd className="truncate" title={lead.source_detail ?? undefined}>
          {tl(`sources.${lead.source}`)}
          {lead.source_detail ? ` · ${lead.source_detail}` : ''}
        </dd>
        <dt className="text-muted-foreground">
          <UserRound className="inline size-3" /> {tl('owner')}
        </dt>
        <dd className="truncate">{owner}</dd>
        {due && (
          <>
            <dt className="text-muted-foreground">
              <AlarmClock className="inline size-3" /> {tl('followUp')}
            </dt>
            <dd className={cn(isPast(due) && 'font-medium text-amber-600')}>{format(due, 'PP p', { locale: dateLocale })}</dd>
          </>
        )}
        {lead.value != null && (
          <>
            <dt className="text-muted-foreground">{tl('field_value')}</dt>
            <dd>
              {lead.value.toLocaleString()} {lead.currency ?? ''}
            </dd>
          </>
        )}
      </dl>
      {answers.length > 0 && (
        <div>
          <button type="button" className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setShowAnswers((v) => !v)}>
            {showAnswers ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} {t('answers', { count: answers.length })}
          </button>
          {showAnswers && (
            <div className="mt-1 space-y-1">
              {answers.map(([q, a]) => (
                <div key={q} className="text-xs">
                  <p className="text-muted-foreground">{q}</p>
                  <p className="whitespace-pre-wrap">{a}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Stage and tags as small chips (chat header). */
export function CustomerChips({ contactId, className }: { contactId: string; className?: string }) {
  const { data } = useCustomer(contactId);
  if (!data) return null;
  const stage = data.lead ? data.stages.find((s) => s.id === data.lead?.stage_id) : null;
  const tags = data.tags.slice(0, 3);
  if (!stage && !tags.length) return null;
  return (
    <div className={cn('flex min-w-0 items-center gap-1 overflow-hidden', className)}>
      {stage && (
        <Link
          href={`/leads?lead=${data.lead?.id}`}
          className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
          style={{ backgroundColor: `${stage.color}22`, color: stage.color }}
          title={stage.name}
        >
          {stage.name}
        </Link>
      )}
      {tags.map((tag) => (
        <span key={tag.id} className="truncate rounded-full px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: `${tag.color}22`, color: tag.color }}>
          {tag.name}
        </span>
      ))}
      {data.tags.length > 3 && <span className="text-[10px] text-muted-foreground">+{data.tags.length - 3}</span>}
    </div>
  );
}
