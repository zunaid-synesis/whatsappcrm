'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { api } from '@/components/leads/shared';
import { MATCH_DEFAULTS, MATCH_LEAD_FIELDS, type MatchConfig, type MatchLeadField } from '@/lib/app-users/core';

interface Data {
  config: MatchConfig;
  properties: string[];
  linked: Record<string, number>;
}
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

/** Settings → Data sources → App users → "Match with leads": which fields link an app user to a lead. */
export function AppUserMatching() {
  const t = useTranslations('AppUsersSettings');
  const [d, setD] = useState<Data | null>(null);
  const [cfg, setCfg] = useState<MatchConfig>(MATCH_DEFAULTS);
  const [prop, setProp] = useState('');
  const [field, setField] = useState<MatchLeadField>('phone');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Data>('/api/app-users/match', { cache: 'no-store' })
      .then((r) => {
        setD(r);
        setCfg(r.config);
      })
      .catch((err: Error) => toast.error(err.message));
  }, []);
  useEffect(load, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ linked: number }>('/api/app-users/match', { method: 'PUT', body: JSON.stringify(cfg) });
      toast.success(t('matchSaved', { count: r.linked }));
      load();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const addRule = () => {
    const p = prop.trim();
    if (!p || cfg.rules.some((r) => r.property === p && r.field === field)) return;
    setCfg((c) => ({ ...c, rules: [...c.rules, { property: p, field }] }));
    setProp('');
  };
  const total = d ? Object.values(d.linked).reduce((a, b) => a + b, 0) : 0;

  return (
    <section className="space-y-3 border-t border-border pt-4">
      <h3 className="text-sm font-semibold">{t('matchTitle')}</h3>
      <p className="text-xs text-muted-foreground">{t('matchHint')}</p>
      {!d ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {(['app_id', 'phone', 'email', 'name'] as const).map((k) => (
              <label key={k} className="flex items-start justify-between gap-3 rounded-md border border-border p-2">
                <span>
                  <span className="block text-sm">{t(`match_${k}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`match_${k}_hint`)}</span>
                </span>
                <Switch checked={cfg[k]} aria-label={t(`match_${k}`)} onCheckedChange={(v) => setCfg((c) => ({ ...c, [k]: v }))} />
              </label>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium">{t('matchRules')}</p>
            {cfg.rules.map((r, i) => (
              <div key={`${r.property}|${r.field}`} className="flex items-center gap-2 text-sm">
                <code className="max-w-48 truncate rounded bg-muted px-1.5 py-0.5 text-xs">{r.property}</code>
                <span className="text-muted-foreground">=</span>
                <span>{t(`leadField_${r.field}`)}</span>
                <Button variant="ghost" size="icon-sm" aria-label={t('removeRule')} onClick={() => setCfg((c) => ({ ...c, rules: c.rules.filter((_, j) => j !== i) }))}>
                  <X className="size-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              <input list="app-user-props" className={`${selectCls} w-48`} value={prop} maxLength={100} placeholder={t('ruleProperty')} aria-label={t('ruleProperty')} onChange={(e) => setProp(e.target.value)} />
              <datalist id="app-user-props">
                {d.properties.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
              <span className="text-sm text-muted-foreground">=</span>
              <select className={selectCls} aria-label={t('ruleField')} value={field} onChange={(e) => setField(e.target.value as MatchLeadField)}>
                {MATCH_LEAD_FIELDS.map((f) => (
                  <option key={f} value={f}>
                    {t(`leadField_${f}`)}
                  </option>
                ))}
              </select>
              <Button variant="outline" size="sm" disabled={!prop.trim() || cfg.rules.length >= 10} onClick={addRule}>
                <Plus className="size-4" /> {t('addRule')}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {total ? t('linkedByMethod', { count: total, detail: Object.entries(d.linked).map(([m, n]) => `${methodLabel(t, m)} ${n}`).join(', ') }) : t('linkedNone')}
            </p>
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              {busy && <Loader2 className="size-4 animate-spin" />} {t('matchSave')}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** "email", "rule:plan" → readable words. */
export function methodLabel(t: (k: string, v?: Record<string, string>) => string, m: string): string {
  if (m.startsWith('rule:')) return t('method_rule', { property: m.slice(5) });
  return ['app_id', 'phone', 'email', 'name', 'manual'].includes(m) ? t(`method_${m}`) : m;
}
