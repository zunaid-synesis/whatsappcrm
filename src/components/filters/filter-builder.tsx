'use client';

import { Plus, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SELECT, type Member } from '@/components/leads/shared';
import { ACTIVITY_TYPES, FIELD_GROUPS, MAX_GROUPS, MAX_RULES, OPS, STATIC_FIELDS, fieldType, type FieldType, type FilterDefinition, type Group, type Op, type Rule, type RuleValue } from '@/lib/filters/core';
import { cn } from '@/lib/utils';

export interface FilterOptions {
  stages: { id: string; name: string; color: string; kind: string }[];
  sources: string[];
  outcomes: { key: string; label: string }[];
  tags: { id: string; name: string; color: string }[];
  custom_fields: { id: string; label: string }[];
  activity_fields: { id: string; label: string; kind: string; enabled: boolean }[];
  all: boolean;
  canAssign: boolean;
  canExport: boolean;
  isAdmin: boolean;
}

const NO_VALUE: Op[] = ['empty', 'not_empty', 'is_true', 'is_false'];

function defaultValue(type: FieldType, op: Op): RuleValue {
  if (NO_VALUE.includes(op)) return null;
  if (type === 'choice') return [];
  if (op === 'last_days' || op === 'older_days' || op === 'next_days') return 7;
  if (type === 'number') return 0;
  return '';
}

/** CC8: groups of conditions; AND / OR inside each group and between groups. */
export function FilterBuilder({ value, onChange, options, members, me }: { value: FilterDefinition; onChange: (d: FilterDefinition) => void; options: FilterOptions; members: Member[]; me: string | null }) {
  const t = useTranslations('Filters');
  const kinds = Object.fromEntries(options.activity_fields.map((f) => [f.id.toLowerCase(), f.kind]));

  const setGroup = (i: number, g: Group) => onChange({ ...value, groups: value.groups.map((x, j) => (j === i ? g : x)) });
  const removeGroup = (i: number) => {
    const groups = value.groups.filter((_, j) => j !== i);
    onChange({ ...value, groups: groups.length ? groups : [{ op: 'and', rules: [] }] });
  };
  const newRule = (): Rule => ({ field: 'stage', op: 'in', value: [] });

  const choicesFor = (field: string): { value: string; label: string; color?: string }[] => {
    if (field === 'stage') return options.stages.map((s) => ({ value: s.id, label: s.name, color: s.color }));
    if (field === 'stage_kind') return ['open', 'won', 'lost'].map((k) => ({ value: k, label: t(`kind.${k}`) }));
    if (field === 'source') return options.sources.map((s) => ({ value: s, label: t(`src.${s}`) }));
    if (field === 'last_outcome') return options.outcomes.map((o) => ({ value: o.key, label: o.label }));
    if (field === 'tags') return options.tags.map((x) => ({ value: x.id, label: x.name, color: x.color }));
    if (field === 'owner')
      return [
        { value: 'me', label: t('ownerMe') },
        { value: 'none', label: t('ownerNone') },
        ...(options.all ? members.filter((m) => m.user_id !== me).map((m) => ({ value: m.user_id, label: m.full_name || t('teammate') })) : []),
      ];
    return [];
  };

  const fieldLabel = (f: string) => {
    if (f.startsWith('custom:')) return options.custom_fields.find((x) => `custom:${x.id}` === f)?.label ?? t('unknownField');
    if (f.startsWith('activity:')) return options.activity_fields.find((x) => `activity:${x.id}` === f)?.label ?? t('unknownField');
    return t(`field.${f}`);
  };

  const ruleRow = (g: Group, gi: number, r: Rule, ri: number) => {
    const type = fieldType(r.field, kinds) ?? 'text';
    const setRule = (next: Rule) => setGroup(gi, { ...g, rules: g.rules.map((x, j) => (j === ri ? next : x)) });
    const choices = type === 'choice' ? choicesFor(r.field) : [];
    const picked = Array.isArray(r.value) ? r.value : [];
    const days = r.op === 'last_days' || r.op === 'older_days' || r.op === 'next_days';
    return (
      <li key={ri} className="flex flex-wrap items-start gap-2">
        <span className="w-10 pt-2 text-right text-xs font-medium uppercase text-muted-foreground">{ri === 0 ? t('where') : t(g.op)}</span>
        <select
          aria-label={t('fieldLabel')}
          className={cn(SELECT, 'max-w-56')}
          value={r.field}
          onChange={(e) => {
            const field = e.target.value;
            const nt = fieldType(field, kinds) ?? 'text';
            const op = OPS[nt][0];
            setRule({ field, op, value: defaultValue(nt, op) });
          }}
        >
          {FIELD_GROUPS.map((fg) => (
            <optgroup key={fg.key} label={t(`group.${fg.key}`)}>
              {fg.fields.map((f) => (
                <option key={f} value={f}>
                  {t(`field.${f}`)}
                </option>
              ))}
            </optgroup>
          ))}
          {options.custom_fields.length > 0 && (
            <optgroup label={t('group.custom')}>
              {options.custom_fields.map((f) => (
                <option key={f.id} value={`custom:${f.id}`}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          )}
          {options.activity_fields.length > 0 && (
            <optgroup label={t('group.activity')}>
              {options.activity_fields
                .filter((f) => ACTIVITY_TYPES[f.kind])
                .map((f) => (
                  <option key={f.id} value={`activity:${f.id}`}>
                    {f.label}
                  </option>
                ))}
            </optgroup>
          )}
          {!(r.field in STATIC_FIELDS) && !options.custom_fields.some((f) => `custom:${f.id}` === r.field) && !options.activity_fields.some((f) => `activity:${f.id}` === r.field) && <option value={r.field}>{fieldLabel(r.field)}</option>}
        </select>
        <select
          aria-label={t('opLabel')}
          className={SELECT}
          value={r.op}
          onChange={(e) => {
            const op = e.target.value as Op;
            const keep = type === 'choice' ? r.value : NO_VALUE.includes(r.op) || days !== (op === 'last_days' || op === 'older_days' || op === 'next_days') ? defaultValue(type, op) : r.value;
            setRule({ ...r, op, value: NO_VALUE.includes(op) ? null : keep ?? defaultValue(type, op) });
          }}
        >
          {OPS[type].map((op) => (
            <option key={op} value={op}>
              {t(`op.${op}`)}
            </option>
          ))}
        </select>
        {!NO_VALUE.includes(r.op) &&
          (type === 'choice' ? (
            <div className="flex min-h-9 max-w-xl flex-1 flex-wrap items-center gap-1 rounded-md border border-input px-1.5 py-1">
              {picked.map((v) => {
                const c = choices.find((x) => x.value === v);
                return (
                  <span key={v} className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs">
                    {c?.color && <span className="size-2 rounded-full" style={{ background: c.color }} />}
                    {c?.label ?? t('unknownValue')}
                    <button type="button" aria-label={t('removeValue')} onClick={() => setRule({ ...r, value: picked.filter((x) => x !== v) })}>
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
              <select
                aria-label={t('addValue')}
                className="h-7 min-w-24 flex-1 bg-transparent text-sm outline-none"
                value=""
                onChange={(e) => e.target.value && setRule({ ...r, value: [...picked, e.target.value] })}
              >
                <option value="">{picked.length ? t('addMore') : t('pick')}</option>
                {choices
                  .filter((c) => !picked.includes(c.value))
                  .map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
              </select>
            </div>
          ) : type === 'date' && !days ? (
            <Input type="date" className="h-9 w-40" value={String(r.value ?? '')} onChange={(e) => setRule({ ...r, value: e.target.value })} />
          ) : type === 'number' || days ? (
            <span className="flex items-center gap-1">
              <Input type="number" className="h-9 w-24" min={days ? 0 : undefined} max={days ? 3650 : undefined} value={r.value === null || r.value === undefined ? '' : String(r.value)} onChange={(e) => setRule({ ...r, value: e.target.value === '' ? '' : Number(e.target.value) })} />
              {days && <span className="text-sm text-muted-foreground">{t('days')}</span>}
            </span>
          ) : (
            <Input className="h-9 w-56" maxLength={200} value={String(r.value ?? '')} onChange={(e) => setRule({ ...r, value: e.target.value })} />
          ))}
        <Button variant="ghost" size="icon" className="size-9" aria-label={t('removeCondition')} onClick={() => setGroup(gi, { ...g, rules: g.rules.filter((_, j) => j !== ri) })}>
          <Trash2 className="size-4" />
        </Button>
      </li>
    );
  };

  return (
    <div className="space-y-2">
      {value.groups.map((g, gi) => (
        <div key={gi}>
          {gi > 0 && (
            <div className="my-2 flex items-center gap-2">
              <div className="h-px flex-1 bg-border" />
              <JoinToggle value={value.op} onChange={(op) => onChange({ ...value, op })} />
              <div className="h-px flex-1 bg-border" />
            </div>
          )}
          <div className="space-y-2 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                {t('matchIn')} <JoinToggle value={g.op} onChange={(op) => setGroup(gi, { ...g, op })} />
              </span>
              {value.groups.length > 1 && (
                <Button variant="ghost" size="sm" onClick={() => removeGroup(gi)}>
                  <Trash2 className="size-4" /> {t('removeGroup')}
                </Button>
              )}
            </div>
            {g.rules.length === 0 ? <p className="text-sm text-muted-foreground">{t('noConditions')}</p> : <ul className="space-y-2">{g.rules.map((r, ri) => ruleRow(g, gi, r, ri))}</ul>}
            <Button variant="outline" size="sm" disabled={g.rules.length >= MAX_RULES} onClick={() => setGroup(gi, { ...g, rules: [...g.rules, newRule()] })}>
              <Plus className="size-4" /> {t('addCondition')}
            </Button>
          </div>
        </div>
      ))}
      <Button variant="ghost" size="sm" disabled={value.groups.length >= MAX_GROUPS} onClick={() => onChange({ ...value, groups: [...value.groups, { op: 'and', rules: [newRule()] }] })}>
        <Plus className="size-4" /> {t('addGroup')}
      </Button>
    </div>
  );
}

function JoinToggle({ value, onChange }: { value: 'and' | 'or'; onChange: (v: 'and' | 'or') => void }) {
  const t = useTranslations('Filters');
  return (
    <span className="inline-flex rounded-md border border-border p-0.5" role="radiogroup">
      {(['and', 'or'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={cn('rounded px-2 py-0.5 text-xs font-semibold uppercase', value === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {t(v)}
        </button>
      ))}
    </span>
  );
}
