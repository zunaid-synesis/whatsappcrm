'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ScrollText } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { api, SELECT } from '@/components/leads/shared';
import { useCan } from '@/hooks/use-can';
import { fillScript, scriptsFor, type CallScript, type ScriptLead, type ScriptValues } from '@/lib/scripts/core';
import { cn } from '@/lib/utils';

let cache: Promise<CallScript[]> | null = null;
export function loadScripts(fresh = false): Promise<CallScript[]> {
  if (fresh || !cache) cache = api<{ scripts: CallScript[] }>('/api/call-scripts', { cache: 'no-store' }).then((d) => d.scripts).catch((e) => ((cache = null), Promise.reject(e)));
  return cache;
}

/** The script for this lead, with the client's details filled in. */
export function ScriptPanel({ lead, values }: { lead: ScriptLead; values: ScriptValues }) {
  const t = useTranslations('CallScreen');
  const isAdmin = useCan('edit-settings');
  const [all, setAll] = useState<CallScript[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);

  useEffect(() => {
    loadScripts().then(setAll).catch(() => setAll([]));
  }, []);

  const matching = useMemo(() => (all ? scriptsFor(all, lead) : []), [all, lead]);
  const others = useMemo(() => (all ?? []).filter((s) => s.enabled && !matching.includes(s)), [all, matching]);
  const script = (all ?? []).find((s) => s.id === pick) ?? matching[0] ?? null;
  const parts = useMemo(() => (script ? fillScript(script.body, values) : []), [script, values]);

  return (
    <section className="flex min-h-0 flex-col rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
        <ScrollText className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">{t('script')}</h2>
        {(matching.length + others.length > 1 || (script && !matching.includes(script))) && (
          <select aria-label={t('chooseScript')} className={cn(SELECT, 'ml-auto h-8 max-w-[60%]')} value={script?.id ?? ''} onChange={(e) => setPick(e.target.value)}>
            {matching.length > 0 && (
              <optgroup label={t('forThisLead')}>
                {matching.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label={t('otherScripts')}>
                {others.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {all === null ? null : !script ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            <p>{all.length ? t('noScriptForLead') : t('noScripts')}</p>
            {isAdmin && (
              <Link href="/settings?tab=calling" className="mt-1 inline-block text-primary hover:underline">
                {t('writeScripts')}
              </Link>
            )}
          </div>
        ) : (
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-foreground">
            {parts.map((p, i) =>
              p.filled ? (
                <mark key={i} className="rounded bg-primary/10 px-0.5 font-medium text-foreground">
                  {p.text}
                </mark>
              ) : p.missing ? (
                <span key={i} className="rounded bg-amber-500/15 px-0.5 text-amber-700 dark:text-amber-400" title={t('missingValue')}>
                  {t(`field.${p.missing}`)}
                </span>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </p>
        )}
      </div>
    </section>
  );
}
