'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, Mail, Phone, PlayCircle, Target, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import { format, formatDistanceToNow } from 'date-fns';

import { Button, buttonVariants } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { api } from '@/components/leads/shared';
import { EmailComposeDialog, type ComposeTarget } from '@/components/email/email-compose-dialog';
import { getDateLocale } from '@/i18n/date-locale';
import type { AppUserRow, LeadBrief } from '@/lib/app-users/list';
import { methodLabel } from '@/components/settings/app-user-matching';

interface AppEvent {
  id: string;
  name: string;
  occurred_at: string;
  duration_seconds: number | string | null;
  recording_url: string | null;
  transcript: string | null;
  properties: Record<string, unknown>;
}
interface Detail {
  user: AppUserRow & { lead: LeadBrief | null; properties: Record<string, unknown> };
  events: AppEvent[];
  more: boolean;
  summary: { name: string; count: number; seconds: number }[];
}

/** "1h 5m", "4m 12s", "38s" */
export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m${r ? ` ${r}s` : ''}`;
  return `${r}s`;
}

const MEDIA = /\.(mp3|m4a|wav|ogg|oga|aac|webm|mp4|mov)(\?|$)/i;
const VIDEO = /\.(mp4|mov|webm)(\?|$)/i;

/** One app user: who they are, their lead, and everything they did in the app. */
export function AppUserPanel({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        {id ? <Body key={id} id={id} onChanged={onChanged} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({ id, onChanged }: { id: string; onChanged: () => void }) {
  const t = useTranslations('AppUsers');
  const ts = useTranslations('AppUsersSettings');
  const router = useRouter();
  const dateLocale = getDateLocale(useLocale());
  const [d, setD] = useState<Detail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [compose, setCompose] = useState<ComposeTarget | null>(null);
  const [showProps, setShowProps] = useState(false);

  useEffect(() => {
    api<Detail>(`/api/app-users/${id}`, { cache: 'no-store' })
      .then(setD)
      .catch((err: Error) => toast.error(err.message));
  }, [id]);

  if (!d) return <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />;
  const u = d.user;
  const label = u.name || u.email || u.phone || u.external_id;

  /** The lead for this person, made now if there is none (after asking). */
  const ensureLead = async (why: 'call' | 'email' | 'make'): Promise<{ id: string; contact_id: string | null; email: string | null } | null> => {
    if (u.lead) return { id: u.lead.id, contact_id: u.lead.contact_id, email: u.email };
    if (why !== 'make' && !window.confirm(t('makeLeadFirst', { name: label }))) return null;
    const r = await api<{ lead: { id: string; contact_id: string | null; email: string | null }; created: boolean }>(`/api/app-users/${u.id}/lead`, { method: 'POST' });
    toast.success(r.created ? t('leadMade') : t('leadLinked'));
    onChanged();
    const fresh = await api<Detail>(`/api/app-users/${id}`, { cache: 'no-store' });
    setD(fresh);
    return r.lead;
  };
  const act = async (k: 'call' | 'email' | 'make') => {
    setBusy(k);
    try {
      const lead = await ensureLead(k);
      if (!lead) return;
      if (k === 'call') router.push(`/leads/${lead.id}/call`);
      if (k === 'email') {
        if (!lead.contact_id || !u.email) toast.error(t('noContactForEmail'));
        else setCompose({ contactId: lead.contact_id, email: u.email, name: u.name, leadId: lead.id });
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const older = async () => {
    const last = d.events[d.events.length - 1];
    if (!last) return;
    setBusy('older');
    try {
      const more = await api<Detail>(`/api/app-users/${id}?before=${encodeURIComponent(last.occurred_at)}`, { cache: 'no-store' });
      setD((x) => (x ? { ...x, events: [...x.events, ...more.events], more: more.more } : x));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const when = (iso: string | null) => (iso ? format(new Date(iso), 'PP p', { locale: dateLocale }) : '–');
  const props = Object.entries(u.properties ?? {});

  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 pb-8">
      <SheetHeader className="p-0">
        <SheetTitle className="truncate pr-8 text-lg">{label}</SheetTitle>
        <div className="min-w-0 space-y-0.5 break-words text-sm text-muted-foreground">
          {u.email && <p className="truncate">{u.email}</p>}
          {u.phone && <p>{u.phone}</p>}
          <p className="text-xs">
            {t('signedUpOn', { when: when(u.signed_up_at) })} · {t('lastSeenAgo', { ago: u.last_seen_at ? formatDistanceToNow(new Date(u.last_seen_at), { addSuffix: true, locale: dateLocale }) : '–' })} · {u.source === 'mixpanel' ? 'Mixpanel' : t('sourceDatabase')}
          </p>
        </div>
      </SheetHeader>

      <div className="flex flex-wrap gap-2">
        {u.phone && (
          <Button size="sm" disabled={!!busy} onClick={() => void act('call')}>
            {busy === 'call' ? <Loader2 className="size-4 animate-spin" /> : <Phone className="size-4" />} {t('call')}
          </Button>
        )}
        {u.email && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act('email')}>
            {busy === 'email' ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />} {t('email')}
          </Button>
        )}
        {u.lead ? (
          <Link href={`/leads?lead=${u.lead.id}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Target className="size-4" /> {t('openLead')}
          </Link>
        ) : (
          (u.phone || u.email) && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act('make')}>
              {busy === 'make' ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />} {t('makeLead')}
            </Button>
          )
        )}
      </div>
      {u.lead ? (
        <p className="text-xs text-muted-foreground">
          {t('leadLine', { stage: u.lead.stage ?? '–', owner: u.lead.owner_name ?? t('nobody') })}
          {u.link_method && ` · ${t('linkedBy', { how: methodLabel(ts, u.link_method) })}`}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">{t('notLeadHint')}</p>
      )}

      {d.summary.length > 0 && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">{t('summary')}</h3>
          <div className="flex flex-wrap gap-2">
            {d.summary.map((s) => (
              <span key={s.name} className="max-w-full rounded-lg border border-border px-2 py-1 text-xs [overflow-wrap:anywhere]">
                <span className="font-medium">{s.name}</span> <span className="tabular-nums text-muted-foreground">×{s.count}</span>
                {s.seconds > 0 && <span className="tabular-nums text-muted-foreground"> · {formatDuration(s.seconds)}</span>}
              </span>
            ))}
          </div>
        </section>
      )}

      {props.length > 0 && (
        <section>
          <button type="button" className="text-sm font-semibold hover:underline" aria-expanded={showProps} onClick={() => setShowProps((v) => !v)}>
            {t('details', { count: props.length })}
          </button>
          {showProps && (
            <dl className="mt-2 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1 text-xs">
              {props.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="break-words text-muted-foreground">{k.replace(/^\$/, '')}</dt>
                  <dd className="break-words [overflow-wrap:anywhere]">{Array.isArray(v) ? v.join(', ') : String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold">{t('activityTitle')}</h3>
        {d.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noActivity')}</p>
        ) : (
          <ol className="ml-1.5 min-w-0 space-y-3 border-l border-border pl-4">
            {d.events.map((e) => {
              const dur = e.duration_seconds === null ? null : Number(e.duration_seconds);
              const extra = Object.entries(e.properties ?? {}).slice(0, 6);
              return (
                <li key={e.id} className="relative min-w-0 [overflow-wrap:anywhere]">
                  <span className="absolute -left-[21px] top-1.5 size-2.5 rounded-full border-2 border-background bg-primary" />
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="text-sm font-medium">{e.name}</span>
                    <span className="text-xs text-muted-foreground">{when(e.occurred_at)}</span>
                  </div>
                  {dur !== null && <p className="text-xs text-muted-foreground">{t('lasted', { duration: formatDuration(dur) })}</p>}
                  {extra.length > 0 && <p className="text-xs text-muted-foreground">{extra.map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(' · ')}</p>}
                  {e.recording_url && (
                    <div className="mt-1">
                      {MEDIA.test(e.recording_url) ? (
                        VIDEO.test(e.recording_url) ? (
                          <video controls preload="none" src={e.recording_url} className="w-full rounded-md" />
                        ) : (
                          <audio controls preload="none" src={e.recording_url} className="w-full" />
                        )
                      ) : null}
                      <a href={e.recording_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                        <PlayCircle className="size-3.5" /> {t('openRecording')}
                      </a>
                    </div>
                  )}
                  {e.transcript && (
                    <details className="mt-1 rounded-md bg-muted/50 p-2 text-xs">
                      <summary className="cursor-pointer font-medium">{t('transcript')}</summary>
                      <p className="mt-1 max-h-80 overflow-y-auto whitespace-pre-wrap">{e.transcript}</p>
                    </details>
                  )}
                </li>
              );
            })}
          </ol>
        )}
        {d.more && (
          <Button variant="ghost" size="sm" className="mt-2" disabled={busy === 'older'} onClick={() => void older()}>
            {busy === 'older' && <Loader2 className="size-4 animate-spin" />} {t('older')}
          </Button>
        )}
      </section>

      <EmailComposeDialog target={compose} onClose={() => setCompose(null)} />
    </div>
  );
}
