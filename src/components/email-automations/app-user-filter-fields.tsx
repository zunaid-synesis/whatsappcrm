'use client';

import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import type { AppUserFilter } from '@/lib/app-users/audience';

const sel = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const num = (v: string) => (v === '' ? undefined : Math.max(1, Math.min(3650, Math.round(Number(v)) || 1)));

/** Filters for app users: who signed up when, who is active or not, who did (or didn't) an event. */
export function AppUserFilterFields({ value, onChange }: { value: AppUserFilter; onChange: (f: AppUserFilter) => void }) {
  const t = useTranslations('EmailAutomations');
  const tApp = useTranslations('AppUsers');
  const set = <K extends keyof AppUserFilter>(k: K, v: AppUserFilter[K]) => {
    const next = { ...value, [k]: v };
    if (v === undefined || v === '') delete next[k];
    onChange(next);
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-sm sm:col-span-2">
        <span className="text-xs text-muted-foreground">{t('fSearch')}</span>
        <Input value={value.q ?? ''} maxLength={100} placeholder={tApp('search')} onChange={(e) => set('q', e.target.value || undefined)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{tApp('source')}</span>
        <select className={sel} value={value.source ?? ''} onChange={(e) => set('source', (e.target.value || undefined) as AppUserFilter['source'])}>
          <option value="">{tApp('sourceAny')}</option>
          <option value="mixpanel">Mixpanel</option>
          <option value="database">{tApp('sourceDatabase')}</option>
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{tApp('leadFilter')}</span>
        <select className={sel} value={value.linked ?? ''} onChange={(e) => set('linked', (e.target.value || undefined) as AppUserFilter['linked'])}>
          <option value="">{tApp('linkedAny')}</option>
          <option value="yes">{tApp('linkedYes')}</option>
          <option value="no">{tApp('linkedNo')}</option>
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fSignedFrom')}</span>
        <input type="date" className={sel} value={value.signed_from ?? ''} onChange={(e) => set('signed_from', e.target.value || undefined)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fSignedTo')}</span>
        <input type="date" className={sel} value={value.signed_to ?? ''} onChange={(e) => set('signed_to', e.target.value || undefined)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fSignedWithin')}</span>
        <Input type="number" min={1} max={3650} value={value.signed_within ?? ''} onChange={(e) => set('signed_within', num(e.target.value))} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fActiveWithin')}</span>
        <Input type="number" min={1} max={3650} value={value.active_within ?? ''} onChange={(e) => set('active_within', num(e.target.value))} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fInactiveFor')}</span>
        <Input type="number" min={1} max={3650} value={value.inactive_for ?? ''} onChange={(e) => set('inactive_for', num(e.target.value))} />
      </label>
      <div />
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fEvent')}</span>
        <Input value={value.event ?? ''} maxLength={200} placeholder={t('fEventPh')} onChange={(e) => set('event', e.target.value || undefined)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fWithinDays')}</span>
        <Input type="number" min={1} max={3650} value={value.event_within ?? ''} disabled={!value.event} onChange={(e) => set('event_within', num(e.target.value))} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fNoEvent')}</span>
        <Input value={value.no_event ?? ''} maxLength={200} placeholder={t('fEventPh')} onChange={(e) => set('no_event', e.target.value || undefined)} />
      </label>
      <label className="space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{t('fWithinDays')}</span>
        <Input type="number" min={1} max={3650} value={value.no_event_within ?? ''} disabled={!value.no_event} onChange={(e) => set('no_event_within', num(e.target.value))} />
      </label>
    </div>
  );
}
