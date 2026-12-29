'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SELECT, api, fetchStages, type StageWithCount } from '@/components/leads/shared';
import { loadScripts } from '@/components/call-screen/script-panel';
import { LEAD_SOURCES } from '@/lib/leads/core';
import { SCRIPT_FIELDS, type CallScript } from '@/lib/scripts/core';

const EXAMPLE = 'Hi {{first_name|there}}, this is {{agent_first_name}} from {{workspace}}. You asked about {{source_detail|our service}} — is now a good time?';

/** Settings → Calling: scripts for the call screen (CC5). */
export function CallScriptsSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('CallScreen.settings');
  const tl = useTranslations('Leads');
  const tf = useTranslations('CallScreen.field');
  const [scripts, setScripts] = useState<CallScript[] | null>(null);
  const [stages, setStages] = useState<StageWithCount[]>([]);
  const [editing, setEditing] = useState<Partial<CallScript> | null>(null);
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(() => {
    loadScripts(true)
      .then(setScripts)
      .catch((err: Error) => toast.error(err.message));
  }, []);
  useEffect(() => {
    load();
    fetchStages().then(setStages).catch(() => undefined);
  }, [load]);

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    try {
      const body = { name: editing.name ?? '', body: editing.body ?? '', stage_id: editing.stage_id ?? null, source: editing.source ?? null, campaign: editing.campaign ?? '', enabled: editing.enabled ?? true };
      if (editing.id) await api(`/api/call-scripts/${editing.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      else await api('/api/call-scripts', { method: 'POST', body: JSON.stringify(body) });
      setEditing(null);
      load();
      toast.success(t('saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const insert = (field: string) => {
    const el = bodyRef.current;
    const tag = `{{${field}}}`;
    const text = editing?.body ?? '';
    const at = el?.selectionStart ?? text.length;
    const next = text.slice(0, at) + tag + text.slice(el?.selectionEnd ?? at);
    setEditing((e) => ({ ...e, body: next }));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + tag.length, at + tag.length);
    });
  };

  const when = (s: CallScript) =>
    [s.stage_id ? stages.find((x) => x.id === s.stage_id)?.name ?? t('removedStage') : null, s.source ? tl(`sources.${s.source}`) : null, s.campaign ? `“${s.campaign}”` : null].filter(Boolean).join(' · ') || t('everyLead');

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!scripts ? (
          <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />
        ) : scripts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('none')}</p>
        ) : (
          <ul className="divide-y divide-border">
            {scripts.map((s) => (
              <li key={s.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{s.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{when(s)}</p>
                </div>
                {canEdit && (
                  <>
                    <Switch
                      aria-label={t('enabled')}
                      checked={s.enabled}
                      onCheckedChange={(v) =>
                        api(`/api/call-scripts/${s.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: v }) })
                          .then(load)
                          .catch((err: Error) => toast.error(err.message))
                      }
                    />
                    <Button variant="ghost" size="icon" className="size-8" aria-label={t('edit')} onClick={() => setEditing(s)}>
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={t('delete')}
                      onClick={() => {
                        if (window.confirm(t('confirmDelete', { name: s.name })))
                          api(`/api/call-scripts/${s.id}`, { method: 'DELETE' })
                            .then(load)
                            .catch((err: Error) => toast.error(err.message));
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setEditing({ name: '', body: scripts?.length ? '' : EXAMPLE, enabled: true })}>
            <Plus className="size-4" /> {t('add')}
          </Button>
        )}
      </CardContent>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing?.id ? t('edit') : t('add')}</DialogTitle>
            <DialogDescription>{t('dialogDesc')}</DialogDescription>
          </DialogHeader>
          {editing && (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <div className="grid gap-1.5">
                <Label htmlFor="cs-name">{t('name')}</Label>
                <Input id="cs-name" maxLength={80} value={editing.name ?? ''} placeholder={t('namePlaceholder')} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="cs-stage">{t('stage')}</Label>
                  <select id="cs-stage" className={SELECT} value={editing.stage_id ?? ''} onChange={(e) => setEditing({ ...editing, stage_id: e.target.value || null })}>
                    <option value="">{t('anyStage')}</option>
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="cs-source">{t('source')}</Label>
                  <select id="cs-source" className={SELECT} value={editing.source ?? ''} onChange={(e) => setEditing({ ...editing, source: (e.target.value || null) as CallScript['source'] })}>
                    <option value="">{t('anySource')}</option>
                    {LEAD_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {tl(`sources.${s}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="cs-campaign">{t('campaign')}</Label>
                  <Input id="cs-campaign" maxLength={200} value={editing.campaign ?? ''} placeholder={t('campaignPlaceholder')} onChange={(e) => setEditing({ ...editing, campaign: e.target.value })} />
                </div>
              </div>
              <p className="-mt-1 text-xs text-muted-foreground">{t('matchHint')}</p>
              <div className="grid gap-1.5">
                <Label htmlFor="cs-body">{t('body')}</Label>
                <Textarea id="cs-body" ref={bodyRef} rows={10} maxLength={10000} value={editing.body ?? ''} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <div className="flex flex-wrap gap-1">
                  {SCRIPT_FIELDS.map((f) => (
                    <button key={f} type="button" onClick={() => insert(f)} className="rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                      {tf(f)}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">{t('fallbackHint', { example: '{{first_name|…}}' })}</p>
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={editing.enabled ?? true} onCheckedChange={(v) => setEditing({ ...editing, enabled: v })} /> {t('enabled')}
                </label>
                <div className="flex gap-2">
                  <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                    {t('cancel')}
                  </Button>
                  <Button type="submit" disabled={busy || !editing.name?.trim() || !editing.body?.trim()}>
                    {busy && <Loader2 className="size-4 animate-spin" />} {t('save')}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
