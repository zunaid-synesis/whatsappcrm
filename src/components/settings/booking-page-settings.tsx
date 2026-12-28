'use client';

import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Copy, ExternalLink, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { hasMinRole } from '@/lib/auth/roles';
import {
  DAY_KEYS,
  DEFAULT_MEETING_TYPE,
  slugify,
  type BookingPageInput,
  type DayKey,
  type MeetingTypeInput,
  type TimeRange,
  REMINDER_OPTIONS,
} from '@/lib/calendar/availability';
import { SettingsPanelHead } from './settings-panel-head';

const SELECT =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary';

function timeZones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
    if (list?.length) return list;
  } catch {}
  return ['UTC', 'Asia/Dhaka', 'Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles'];
}

function Num({ value, onChange, min, max, label }: { value: number; onChange: (n: number) => void; min: number; max: number; label: string }) {
  return (
    <label className="block text-xs text-muted-foreground">
      {label}
      <Input
        className="mt-1"
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))}
      />
    </label>
  );
}

/** Settings → Booking page: each member's own public page for demos. */
export function BookingPageSettings() {
  const t = useTranslations('BookingSettings');
  const { accountRole } = useAuth();
  const allowed = !!accountRole && hasMinRole(accountRole, 'agent');
  const [page, setPage] = useState<BookingPageInput | null>(null);
  const [saved, setSaved] = useState<string>('');
  const [exists, setExists] = useState(false);
  const [saving, setSaving] = useState(false);
  const [origin, setOrigin] = useState('');
  const zones = useMemo(timeZones, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    if (!allowed) return;
    void (async () => {
      const res = await fetch('/api/calendar/booking-page');
      if (!res.ok) {
        toast.error(t('loadFailed'));
        return;
      }
      const body = (await res.json()) as { exists: boolean; page: BookingPageInput };
      const p = body.page;
      if (!body.exists) p.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      setPage(p);
      setExists(body.exists);
      setSaved(body.exists ? JSON.stringify(p) : '');
    })();
  }, [allowed, t]);

  if (!allowed) {
    return (
      <section>
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <p className="text-sm text-muted-foreground">{t('viewerNote')}</p>
      </section>
    );
  }
  if (!page) {
    return (
      <section>
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('loading')}
        </p>
      </section>
    );
  }

  const dirty = JSON.stringify(page) !== saved;
  const link = `${origin}/book/${page.slug}`;
  const set = (patch: Partial<BookingPageInput>) => setPage({ ...page, ...patch });
  const setDay = (k: DayKey, ranges: TimeRange[]) => set({ weekly_hours: { ...page.weekly_hours, [k]: ranges } });
  const setType = (i: number, patch: Partial<MeetingTypeInput>) =>
    set({ meeting_types: page.meeting_types.map((mt, j) => (j === i ? { ...mt, ...patch } : mt)) });
  const dayName = (k: DayKey) =>
    new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + Number(k))));

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/calendar/booking-page', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(page),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; page?: BookingPageInput };
      if (!res.ok || !body.page) throw new Error(body.error ?? t('saveFailed'));
      setPage(body.page);
      setSaved(JSON.stringify(body.page));
      setExists(true);
      toast.success(t('saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="pb-20">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{t('pageCard')}</CardTitle>
            <CardDescription>{t('pageCardDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div>
                <p className="text-sm font-medium text-foreground">{t('enable')}</p>
                <p className="text-xs text-muted-foreground">{t('enableDesc')}</p>
              </div>
              <Switch checked={page.enabled} onCheckedChange={(v) => set({ enabled: v })} aria-label={t('enable')} />
            </div>
            <label className="block text-sm">
              <span className="font-medium text-foreground">{t('linkName')}</span>
              <div className="mt-1 flex items-center gap-2">
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{origin}/book/</span>
                <Input value={page.slug} maxLength={40} onChange={(e) => set({ slug: slugify(e.target.value) || e.target.value.toLowerCase() })} />
              </div>
            </label>
            {exists && page.enabled && !dirty && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-primary/5 p-3 text-sm">
                <span className="min-w-0 flex-1 truncate text-primary">{link}</span>
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success(t('copied')))}>
                  <Copy className="size-3.5" /> {t('copy')}
                </Button>
                <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary">
                  <ExternalLink className="size-3.5" /> {t('open')}
                </a>
              </div>
            )}
            <label className="block text-sm">
              <span className="font-medium text-foreground">{t('pageTitle')}</span>
              <Input className="mt-1" maxLength={120} value={page.title} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-foreground">{t('welcome')}</span>
              <textarea
                className="mt-1 min-h-20 w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm outline-none focus:border-primary"
                maxLength={1000}
                value={page.welcome_text ?? ''}
                onChange={(e) => set({ welcome_text: e.target.value || null })}
              />
            </label>
            <label className="block text-sm">
              <span className="font-medium text-foreground">{t('meetingLink')}</span>
              <Input
                className="mt-1"
                type="url"
                placeholder="https://"
                maxLength={500}
                value={page.fixed_meeting_url ?? ''}
                onChange={(e) => set({ fixed_meeting_url: e.target.value || null })}
              />
              <span className="mt-1 block text-xs text-muted-foreground">{t('meetingLinkHint')}</span>
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{t('hoursCard')}</CardTitle>
            <CardDescription>{t('hoursCardDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <label className="block text-sm">
              <span className="font-medium text-foreground">{t('timezone')}</span>
              <select className={`${SELECT} mt-1`} value={page.timezone} onChange={(e) => set({ timezone: e.target.value })}>
                {(zones.includes(page.timezone) ? zones : [page.timezone, ...zones]).map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
            {DAY_KEYS.map((k) => {
              const ranges = page.weekly_hours[k] ?? [];
              return (
                <div key={k} className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start">
                  <label className="flex w-36 shrink-0 items-center gap-2 text-sm font-medium text-foreground">
                    <Switch
                      checked={ranges.length > 0}
                      onCheckedChange={(v) => setDay(k, v ? [{ start: '09:00', end: '17:00' }] : [])}
                      aria-label={dayName(k)}
                    />
                    {dayName(k)}
                  </label>
                  <div className="flex-1 space-y-2">
                    {ranges.length === 0 && <p className="pt-1.5 text-sm text-muted-foreground">{t('unavailable')}</p>}
                    {ranges.map((r, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input
                          type="time"
                          className="w-32"
                          value={r.start}
                          onChange={(e) => setDay(k, ranges.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))}
                        />
                        <span className="text-muted-foreground">–</span>
                        <Input
                          type="time"
                          className="w-32"
                          value={r.end === '24:00' ? '23:59' : r.end}
                          onChange={(e) => setDay(k, ranges.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))}
                        />
                        <Button variant="ghost" size="icon-sm" aria-label={t('removeRange')} onClick={() => setDay(k, ranges.filter((_, j) => j !== i))}>
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    ))}
                    {ranges.length > 0 && ranges.length < 6 && (
                      <button
                        type="button"
                        className="text-xs text-primary"
                        onClick={() => setDay(k, [...ranges, { start: ranges[ranges.length - 1].end < '20:00' ? ranges[ranges.length - 1].end : '18:00', end: '21:00' }])}
                      >
                        + {t('addRange')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            <DaysOff
              value={page.date_overrides.filter((o) => o.ranges.length === 0).map((o) => o.date)}
              onChange={(dates) => set({ date_overrides: [...page.date_overrides.filter((o) => o.ranges.length > 0), ...dates.map((date) => ({ date, ranges: [] }))] })}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-foreground">{t('typesCard')}</CardTitle>
            <CardDescription>{t('typesCardDesc')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {page.meeting_types.map((mt, i) => (
              <div key={mt.id ?? `new-${i}`} className="space-y-3 rounded-md border border-border p-3">
                <div className="flex items-center gap-2">
                  <Input value={mt.name} maxLength={80} onChange={(e) => setType(i, { name: e.target.value })} aria-label={t('typeName')} />
                  <Switch checked={mt.enabled} onCheckedChange={(v) => setType(i, { enabled: v })} aria-label={t('typeEnabled')} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={page.meeting_types.length <= 1}
                    aria-label={t('removeType')}
                    onClick={() => set({ meeting_types: page.meeting_types.filter((_, j) => j !== i) })}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
                <label className="block text-xs text-muted-foreground">
                  {t('typeLink')}
                  <Input className="mt-1" value={mt.slug} maxLength={40} onChange={(e) => setType(i, { slug: slugify(e.target.value) })} />
                </label>
                <label className="block text-xs text-muted-foreground">
                  {t('typeDescription')}
                  <textarea
                    className="mt-1 min-h-14 w-full rounded-lg border border-border bg-muted px-3 py-2 text-sm text-foreground outline-none focus:border-primary"
                    maxLength={500}
                    value={mt.description ?? ''}
                    onChange={(e) => setType(i, { description: e.target.value || null })}
                  />
                </label>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Num label={t('duration')} min={5} max={480} value={mt.duration_min} onChange={(n) => setType(i, { duration_min: n })} />
                  <Num label={t('step')} min={5} max={240} value={mt.slot_step_min} onChange={(n) => setType(i, { slot_step_min: n })} />
                  <Num label={t('bufferBefore')} min={0} max={240} value={mt.buffer_before_min} onChange={(n) => setType(i, { buffer_before_min: n })} />
                  <Num label={t('bufferAfter')} min={0} max={240} value={mt.buffer_after_min} onChange={(n) => setType(i, { buffer_after_min: n })} />
                  <Num label={t('notice')} min={0} max={43200} value={mt.min_notice_min} onChange={(n) => setType(i, { min_notice_min: n })} />
                  <Num label={t('daysAhead')} min={1} max={365} value={mt.max_days_ahead} onChange={(n) => setType(i, { max_days_ahead: n })} />
                </div>
                <div className="flex flex-wrap gap-4 text-sm">
                  <label className="flex items-center gap-2 text-foreground">
                    <Switch checked={mt.require_email} onCheckedChange={(v) => setType(i, { require_email: v })} /> {t('requireEmail')}
                  </label>
                  <label className="flex items-center gap-2 text-foreground">
                    <Switch checked={mt.ask_company} onCheckedChange={(v) => setType(i, { ask_company: v })} /> {t('askCompany')}
                  </label>
                </div>
              </div>
            ))}
            {page.meeting_types.length < 10 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  set({
                    meeting_types: [
                      ...page.meeting_types,
                      { ...DEFAULT_MEETING_TYPE, name: t('newTypeName'), slug: `meeting-${page.meeting_types.length + 1}` },
                    ],
                  })
                }
              >
                <Plus className="size-4" /> {t('addType')}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      {page && <CustomerMessages page={page} onChange={(patch) => setPage({ ...page, ...patch })} />}

      {(dirty || !exists) && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 p-3 pb-safe backdrop-blur lg:left-64">
          <div className="mx-auto flex max-w-4xl justify-end gap-2">
            {exists && (
              <Button variant="ghost" onClick={() => setPage(JSON.parse(saved) as BookingPageInput)}>
                {t('discard')}
              </Button>
            )}
            <Button onClick={() => void save()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              {exists ? t('save') : t('create')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function DaysOff({ value, onChange }: { value: string[]; onChange: (dates: string[]) => void }) {
  const t = useTranslations('BookingSettings');
  const [pick, setPick] = useState('');
  const sorted = [...value].sort();
  return (
    <div className="rounded-md border border-border p-3">
      <p className="text-sm font-medium text-foreground">{t('daysOff')}</p>
      <p className="text-xs text-muted-foreground">{t('daysOffDesc')}</p>
      <div className="mt-2 flex items-center gap-2">
        <Input type="date" className="w-44" value={pick} onChange={(e) => setPick(e.target.value)} />
        <Button
          size="sm"
          variant="outline"
          disabled={!pick || value.includes(pick)}
          onClick={() => {
            onChange([...value, pick]);
            setPick('');
          }}
        >
          {t('addDayOff')}
        </Button>
      </div>
      {sorted.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {sorted.map((d) => (
            <span key={d} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
              {d}
              <button type="button" aria-label={t('removeDayOff')} onClick={() => onChange(value.filter((x) => x !== d))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

interface ApprovedTemplate {
  name: string;
  language: string | null;
  body_text: string;
}

/** Messages to the customer: on/off, reminder times, WhatsApp template. */
function CustomerMessages({
  page,
  onChange,
}: {
  page: BookingPageInput;
  onChange: (patch: Partial<BookingPageInput>) => void;
}) {
  const t = useTranslations('BookingSettings');
  const [templates, setTemplates] = useState<ApprovedTemplate[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void createClient()
      .from('message_templates')
      .select('name, language, body_text')
      .eq('status', 'Approved')
      .order('name')
      .then(({ data }) => {
        if (!cancelled) setTemplates((data as ApprovedTemplate[] | null) ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const lead = (m: number) =>
    m === 1440 ? t('leadDay') : m % 60 === 0 ? t('leadHours', { n: m / 60 }) : t('leadMinutes', { n: m });
  const toggle = (m: number) => {
    const has = page.reminder_offsets_min.includes(m);
    const next = has ? page.reminder_offsets_min.filter((x) => x !== m) : [...page.reminder_offsets_min, m];
    onChange({ reminder_offsets_min: next.sort((a, b) => b - a).slice(0, 4) });
  };
  const current = page.wa_template ? `${page.wa_template.name}|${page.wa_template.language ?? ''}` : '';

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-foreground">{t('messagesCard')}</CardTitle>
        <CardDescription>{t('messagesCardDesc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{t('requireApproval')}</p>
            <p className="text-xs text-muted-foreground">{t('requireApprovalDesc')}</p>
          </div>
          <Switch
            checked={page.require_approval}
            onCheckedChange={(v) => onChange({ require_approval: v })}
            aria-label={t('requireApproval')}
          />
        </div>

        <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{t('notifyCustomer')}</p>
            <p className="text-xs text-muted-foreground">{t('notifyCustomerDesc')}</p>
          </div>
          <Switch
            checked={page.notify_customer}
            onCheckedChange={(v) => onChange({ notify_customer: v })}
            aria-label={t('notifyCustomer')}
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">{t('reminders')}</p>
          <p className="text-xs text-muted-foreground">{t('remindersDesc')}</p>
          <div className="flex flex-wrap gap-2">
            {REMINDER_OPTIONS.map((m) => {
              const on = page.reminder_offsets_min.includes(m);
              return (
                <button
                  key={m}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(m)}
                  disabled={!on && page.reminder_offsets_min.length >= 4}
                  className={
                    'rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-40 ' +
                    (on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground')
                  }
                >
                  {lead(m)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="wa-template" className="text-sm font-medium text-foreground">
            {t('waTemplate')}
          </label>
          <p className="text-xs text-muted-foreground">{t('waTemplateDesc')}</p>
          <select
            id="wa-template"
            value={current}
            onChange={(e) => {
              const [name, language] = e.target.value.split('|');
              onChange({ wa_template: name ? { name, language: language || null } : null });
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground"
          >
            <option value="">{t('waTemplateNone')}</option>
            {current && !templates?.some((x) => `${x.name}|${x.language ?? ''}` === current) && (
              <option value={current}>{page.wa_template?.name}</option>
            )}
            {(templates ?? []).map((x) => (
              <option key={`${x.name}|${x.language ?? ''}`} value={`${x.name}|${x.language ?? ''}`}>
                {x.name}
                {x.language ? ` (${x.language})` : ''}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{t('waTemplateHint')}</p>
        </div>
      </CardContent>
    </Card>
  );
}
