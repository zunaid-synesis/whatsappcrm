'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { ImageUp, Loader2, MessageSquare, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { useAuth } from '@/hooks/use-auth';
import { useBranding } from '@/components/branding-provider';
import { canEditSettings } from '@/lib/auth/roles';
import { cn } from '@/lib/utils';
import {
  APP_NAME_MAX,
  BRAND_FONTS,
  DEFAULT_MODES,
  EMPTY_BRANDING,
  FONT_SCALES,
  LOGO_MAX_BYTES,
  isHexColor,
  readableOn,
  shade,
  withAlpha,
  type BrandingSettings,
  type FontScale,
} from '@/lib/branding/branding';
import { SettingsPanelHead } from './settings-panel-head';

const BRAND_PRESETS = ['#7c3aed', '#2563eb', '#059669', '#dc2626', '#ea580c', '#db2777', '#0f766e', '#111827'];
const CHROME_PRESETS = ['#0f172a', '#1e1b4b', '#052e16', '#ffffff', '#f8fafc', '#18181b'];
const DEFAULT_BRAND = '#7c3aed';
const DEFAULT_CHROME = '#0f172a';

type Draft = Omit<BrandingSettings, 'logo_url'>;

function draftFrom(b: Partial<BrandingSettings>): Draft {
  const { logo_url: _logo, ...rest } = { ...EMPTY_BRANDING, ...b };
  void _logo;
  return rest;
}

function ColorField({
  id,
  value,
  onChange,
  presets,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  presets: string[];
  disabled?: boolean;
}) {
  const [text, setText] = useState(value);
  // Follow outside changes (picker, presets) without an effect.
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    setText(value);
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="color"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-border bg-transparent p-1 disabled:cursor-not-allowed"
        />
        <Input
          value={text}
          disabled={disabled}
          maxLength={7}
          onChange={(e) => {
            const v = e.target.value.trim();
            setText(v);
            if (isHexColor(v)) onChange(v.toLowerCase());
          }}
          className="w-28 font-mono text-sm"
          aria-label={id}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            disabled={disabled}
            onClick={() => onChange(p)}
            aria-label={p}
            className={cn(
              'h-7 w-7 rounded-full border border-border transition-transform hover:scale-110 disabled:opacity-50',
              value === p && 'ring-2 ring-ring ring-offset-2 ring-offset-background',
            )}
            style={{ backgroundColor: p }}
          />
        ))}
      </div>
    </div>
  );
}

export function BrandingSettings() {
  const t = useTranslations('BrandingSettings');
  const router = useRouter();
  const current = useBranding();
  const { accountRole } = useAuth();
  const canEdit = accountRole ? canEditSettings(accountRole) : false;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saved, setSaved] = useState<Draft>(draftFrom(EMPTY_BRANDING));
  const [draft, setDraft] = useState<Draft>(draftFrom(EMPTY_BRANDING));
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!canEdit) {
      setLoading(false);
      return;
    }
    try {
      const res = await fetch('/api/branding');
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || t('loadFailed'));
      const d = draftFrom(body.branding);
      setSaved(d);
      setDraft(d);
      setLogoUrl(body.branding.logo_url ?? null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [canEdit, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const save = async (next: Draft = draft) => {
    setSaving(true);
    try {
      const res = await fetch('/api/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || t('saveFailed'));
      const d = draftFrom(body.branding);
      setSaved(d);
      setDraft(d);
      toast.success(t('saved'));
      // Re-render the server layout so the new look applies everywhere.
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const uploadLogo = async (file: File) => {
    if (file.size > LOGO_MAX_BYTES) {
      toast.error(t('logoTooBig'));
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/branding/logo', { method: 'POST', body: form });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || t('logoFailed'));
      setLogoUrl(body.logo_url);
      toast.success(t('logoSaved'));
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('logoFailed'));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const removeLogo = async () => {
    setUploading(true);
    try {
      const res = await fetch('/api/branding/logo', { method: 'DELETE' });
      if (!res.ok) throw new Error((await res.json()).error || t('logoFailed'));
      setLogoUrl(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('logoFailed'));
    } finally {
      setUploading(false);
    }
  };

  const resetAll = async () => {
    if (!window.confirm(t('resetConfirm'))) return;
    if (logoUrl) await removeLogo();
    await save(draftFrom(EMPTY_BRANDING));
  };

  if (!canEdit) {
    return (
      <section className="max-w-3xl">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <Alert>
          <AlertDescription>{t('adminOnly')}</AlertDescription>
        </Alert>
      </section>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {t('loading')}
      </div>
    );
  }

  // Live preview: the draft applied to a small mock of the app.
  const brand = draft.brand_color ?? DEFAULT_BRAND;
  const chrome = draft.chrome_color;
  const font = BRAND_FONTS.find((f) => f.id === (draft.font ?? 'inter'))!;
  const previewStyle = {
    '--primary': brand,
    '--primary-foreground': readableOn(brand),
    '--primary-hover': shade(brand, -0.1),
    '--primary-soft': withAlpha(brand, 0.12),
    fontFamily: font.id === 'inter' ? undefined : `var(${font.cssVar})`,
    fontSize: `calc(1rem * ${parseFloat(FONT_SCALES[draft.font_scale ?? 'md']) / 100})`,
  } as CSSProperties;
  const previewName = draft.app_name?.trim() || current.name;
  const previewLogo = logoUrl ?? current.logo;

  return (
    <section className="max-w-3xl space-y-4 animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />

      {/* Preview */}
      <Card>
        <CardHeader>
          <CardTitle>{t('previewTitle')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div
            style={previewStyle}
            className="flex flex-col overflow-hidden rounded-lg border border-border text-[0.875em] sm:flex-row"
          >
            <div
              className="flex w-full shrink-0 flex-col gap-2 p-3 sm:w-40"
              style={
                chrome
                  ? { backgroundColor: chrome, color: readableOn(chrome) }
                  : undefined
              }
            >
              <div className="flex items-center gap-2 font-semibold">
                {previewLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={previewLogo} alt="" className="h-6 w-6 rounded bg-white object-contain p-0.5" />
                ) : (
                  <span className="flex h-6 w-6 items-center justify-center rounded bg-primary text-primary-foreground">
                    <MessageSquare className="h-3.5 w-3.5" />
                  </span>
                )}
                <span className="truncate">{previewName}</span>
              </div>
              <span className="rounded bg-primary-soft px-2 py-1 text-primary">{t('previewInbox')}</span>
              <span className="px-2 py-1 opacity-70">{t('previewContacts')}</span>
            </div>
            <div className="flex flex-1 flex-col gap-3 bg-background p-4">
              <p className="font-semibold text-foreground">{t('previewHeading')}</p>
              <p className="text-muted-foreground">{t('previewBody')}</p>
              <div className="flex flex-wrap gap-2">
                <span className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground">{t('previewButton')}</span>
                <span className="rounded-md border border-border px-3 py-1.5 text-foreground">{t('previewSecondary')}</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Identity */}
      <Card>
        <CardHeader>
          <CardTitle>{t('identityTitle')}</CardTitle>
          <CardDescription>{t('identityDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="brand-name">{t('nameLabel')}</Label>
            <Input
              id="brand-name"
              value={draft.app_name ?? ''}
              maxLength={APP_NAME_MAX}
              placeholder={current.name}
              onChange={(e) => set('app_name', e.target.value || null)}
            />
          </div>
          <div className="space-y-2">
            <Label>{t('logoLabel')}</Label>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-border bg-white">
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoUrl} alt={t('logoLabel')} className="h-full w-full object-contain p-1.5" />
                ) : (
                  <ImageUp className="h-6 w-6 text-slate-400" />
                )}
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadLogo(f);
                }}
              />
              <Button type="button" variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
                {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageUp className="mr-2 h-4 w-4" />}
                {logoUrl ? t('logoReplace') : t('logoUpload')}
              </Button>
              {logoUrl && (
                <Button type="button" variant="ghost" disabled={uploading} onClick={() => void removeLogo()}>
                  <Trash2 className="mr-2 h-4 w-4" /> {t('logoRemove')}
                </Button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{t('logoHint')}</p>
          </div>
        </CardContent>
      </Card>

      {/* Colors */}
      <Card>
        <CardHeader>
          <CardTitle>{t('colorsTitle')}</CardTitle>
          <CardDescription>{t('colorsDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="brand-color">{t('brandColor')}</Label>
              <Switch
                checked={!!draft.brand_color}
                onCheckedChange={(on: boolean) => set('brand_color', on ? DEFAULT_BRAND : null)}
                aria-label={t('brandColor')}
              />
            </div>
            <p className="text-xs text-muted-foreground">{t('brandColorHint')}</p>
            {draft.brand_color && (
              <ColorField
                id="brand-color"
                value={draft.brand_color}
                onChange={(v) => set('brand_color', v)}
                presets={BRAND_PRESETS}
              />
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="chrome-color">{t('chromeColor')}</Label>
              <Switch
                checked={!!draft.chrome_color}
                onCheckedChange={(on: boolean) => set('chrome_color', on ? DEFAULT_CHROME : null)}
                aria-label={t('chromeColor')}
              />
            </div>
            <p className="text-xs text-muted-foreground">{t('chromeColorHint')}</p>
            {draft.chrome_color && (
              <ColorField
                id="chrome-color"
                value={draft.chrome_color}
                onChange={(v) => set('chrome_color', v)}
                presets={CHROME_PRESETS}
              />
            )}
          </div>

          <div className="space-y-2">
            <Label>{t('modeLabel')}</Label>
            <p className="text-xs text-muted-foreground">{t('modeHint')}</p>
            <div className="flex flex-wrap gap-2">
              {[null, ...DEFAULT_MODES].map((m) => (
                <Button
                  key={m ?? 'default'}
                  type="button"
                  size="sm"
                  variant={draft.default_mode === m ? 'default' : 'outline'}
                  onClick={() => set('default_mode', m)}
                >
                  {t(`mode.${m ?? 'default'}`)}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Typography */}
      <Card>
        <CardHeader>
          <CardTitle>{t('typeTitle')}</CardTitle>
          <CardDescription>{t('typeDesc')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label>{t('fontLabel')}</Label>
            <div className="grid gap-2 sm:grid-cols-2">
              {BRAND_FONTS.map((f) => {
                const active = (draft.font ?? 'inter') === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => set('font', f.id === 'inter' ? null : f.id)}
                    className={cn(
                      'rounded-lg border px-3 py-2 text-left transition-colors',
                      active ? 'border-primary bg-primary-soft' : 'border-border hover:bg-muted',
                    )}
                    style={{ fontFamily: `var(${f.id === 'inter' ? '--font-sans' : f.cssVar})` }}
                  >
                    <span className="block text-sm font-medium text-foreground">{f.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {f.id === 'hind-siliguri' ? 'আমাদের সাথে কথা বলুন · Aa' : 'The quick brown fox · Aa'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            <Label>{t('sizeLabel')}</Label>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(FONT_SCALES) as FontScale[]).map((s) => (
                <Button
                  key={s}
                  type="button"
                  size="sm"
                  variant={(draft.font_scale ?? 'md') === s ? 'default' : 'outline'}
                  onClick={() => set('font_scale', s === 'md' ? null : s)}
                >
                  {t(`size.${s}`)}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Phones: Discard + Save share the first row, Reset sits under them. */}
      <div className="sticky bottom-0 z-10 -mx-1 flex flex-col-reverse gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
        <Button type="button" variant="ghost" className="self-start" onClick={() => void resetAll()} disabled={saving || uploading}>
          <RotateCcw className="mr-2 h-4 w-4" /> {t('reset')}
        </Button>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button type="button" variant="outline" disabled={!dirty || saving} onClick={() => setDraft(saved)}>
            {t('discard')}
          </Button>
          <Button type="button" disabled={!dirty || saving} onClick={() => void save()}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
        </div>
      </div>
    </section>
  );
}
