'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Fingerprint, KeyRound, Loader2, Plus, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { createClient } from '@/lib/supabase/client';
import { verifiedFactors, type FactorLike } from '@/lib/auth/mfa';
import { passkeyErrorMessage, passkeysSupported } from '@/lib/auth/passkey-errors';

interface TotpSetup {
  factorId: string;
  qr: string;
  secret: string;
}

/** A name for a new passkey, from the device it's made on. */
function deviceName(): string {
  if (typeof navigator === 'undefined') return 'Passkey';
  const ua = navigator.userAgent;
  const os = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /mac/i.test(ua) ? 'Mac' : /windows/i.test(ua) ? 'Windows' : 'This device';
  return `${os} passkey`;
}

/**
 * Two-step sign-in: authenticator app codes and passkeys (fingerprint,
 * face or device PIN). `onChange` fires after a method is added or
 * removed, so a gate can re-check.
 */
export function TwoStepCard({ onChange, showRequireSwitch = true }: { onChange?: () => void; showRequireSwitch?: boolean }) {
  const t = useTranslations('TwoStep');
  const locale = useLocale();
  const supabase = createClient();
  const [factors, setFactors] = useState<FactorLike[] | null>(null);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [security, setSecurity] = useState<{ required: boolean; role: string | null } | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.auth.mfa.listFactors();
    setFactors(verifiedFactors(data?.all as FactorLike[] | undefined));
    fetch('/api/account/security', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setSecurity({ required: !!d.required, role: d.role ?? null }))
      .catch(() => undefined);
  }, [supabase]);
  useEffect(() => {
    // Load once on mount; load() sets state after awaiting the API.
    void load();
  }, [load]);

  const changed = async () => {
    await load();
    onChange?.();
  };

  const startApp = async () => {
    setBusy('app');
    try {
      // Clear half-finished setups first; Supabase refuses a second one.
      const { data } = await supabase.auth.mfa.listFactors();
      for (const f of (data?.all ?? []) as FactorLike[]) {
        if (f.factor_type === 'totp' && f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: en, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator app ${new Date().toISOString().slice(0, 16)}` });
      if (error || !en) throw error ?? new Error('enroll');
      setSetup({ factorId: en.id, qr: en.totp.qr_code, secret: en.totp.secret });
      setCode('');
    } catch (err) {
      toast.error(/disabled/i.test(String((err as Error)?.message)) ? t('appOff') : (err as Error)?.message || t('failed'));
    } finally {
      setBusy(null);
    }
  };
  const cancelApp = async () => {
    if (setup) await supabase.auth.mfa.unenroll({ factorId: setup.factorId }).catch(() => undefined);
    setSetup(null);
  };
  const confirmApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setup) return;
    setBusy('confirm');
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup.factorId, code: code.replace(/\s/g, '') });
    setBusy(null);
    if (error) {
      toast.error(t('wrongCode'));
      return;
    }
    setSetup(null);
    toast.success(t('appAdded'));
    await changed();
  };

  const addPasskey = async () => {
    setBusy('passkey');
    const { error } = await supabase.auth.mfa.webauthn.register({ friendlyName: `${deviceName()} ${new Date().toISOString().slice(0, 10)}` });
    setBusy(null);
    if (error) {
      toast.error(passkeyErrorMessage(error, t) ?? (error.message || t('failed')));
      return;
    }
    toast.success(t('passkeyAdded'));
    await changed();
  };

  const remove = async (f: FactorLike) => {
    const last = (factors?.length ?? 0) <= 1;
    if (last && security?.required) {
      toast.error(t('cantRemoveLast'));
      return;
    }
    if (!window.confirm(last ? t('removeLastConfirm') : t('removeConfirm'))) return;
    setBusy(f.id);
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id });
    setBusy(null);
    if (error) {
      toast.error(error.message || t('failed'));
      return;
    }
    // Refresh the session so its level matches what's left.
    await supabase.auth.refreshSession().catch(() => undefined);
    await changed();
  };

  const setRequired = async (on: boolean) => {
    if (on && !window.confirm(t('requireConfirm'))) return;
    setBusy('require');
    try {
      const r = await fetch('/api/account/security', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ required: on }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || t('failed'));
      setSecurity((s) => (s ? { ...s, required: on } : s));
      toast.success(on ? t('requireOn') : t('requireOff'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' }) : '');
  const isAdmin = security?.role === 'owner' || security?.role === 'admin';
  const hasApp = !!factors?.some((f) => f.factor_type === 'totp');

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4" /> {t('title')}
        </CardTitle>
        <CardDescription>{t('desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!factors ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : (
          <>
            <p className={factors.length ? 'text-sm font-medium text-emerald-600 dark:text-emerald-400' : 'text-sm text-muted-foreground'}>{factors.length ? t('on', { count: factors.length }) : t('off')}</p>
            {factors.length > 0 && (
              <ul className="divide-y divide-border rounded-md border border-border">
                {factors.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    {f.factor_type === 'webauthn' ? <Fingerprint className="size-4 text-muted-foreground" /> : <Smartphone className="size-4 text-muted-foreground" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{f.factor_type === 'webauthn' ? (f.friendly_name || t('passkey')) : t('app')}</p>
                      <p className="text-xs text-muted-foreground">{t('added', { date: fmt(f.created_at) })}</p>
                    </div>
                    <Button size="sm" variant="ghost" className="text-destructive" disabled={busy !== null} onClick={() => void remove(f)} aria-label={t('remove')}>
                      {busy === f.id ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            {setup ? (
              <form onSubmit={confirmApp} className="space-y-3 rounded-md border border-border p-3">
                <p className="text-sm font-medium">{t('scanTitle')}</p>
                <p className="text-xs text-muted-foreground">{t('scanHint')}</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={setup.qr} alt={t('qrAlt')} className="mx-auto size-44 rounded bg-white p-2" />
                <p className="text-center text-xs text-muted-foreground">
                  {t('orKey')} <span className="select-all break-all font-mono text-foreground">{setup.secret}</span>
                </p>
                <Input inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="123456" value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d\s]/g, ''))} className="text-center font-mono tracking-[0.3em]" aria-label={t('codeLabel')} />
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => void cancelApp()}>
                    {t('cancel')}
                  </Button>
                  <Button type="submit" size="sm" disabled={busy !== null || code.replace(/\s/g, '').length !== 6}>
                    {busy === 'confirm' && <Loader2 className="size-4 animate-spin" />} {t('turnOn')}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap gap-2">
                {passkeysSupported() && (
                  <Button size="sm" disabled={busy !== null} onClick={() => void addPasskey()}>
                    {busy === 'passkey' ? <Loader2 className="size-4 animate-spin" /> : <Fingerprint className="size-4" />} {t('addPasskey')}
                  </Button>
                )}
                {!hasApp && (
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void startApp()}>
                    {busy === 'app' ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} {t('addApp')}
                  </Button>
                )}
              </div>
            )}
            <p className="text-xs text-muted-foreground">{t('tipTwo')}</p>

            {showRequireSwitch && isAdmin && (
              <div className="flex items-start justify-between gap-3 border-t border-border pt-4">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <KeyRound className="size-4" /> {t('requireTitle')}
                  </p>
                  <p className="text-xs text-muted-foreground">{t('requireDesc')}</p>
                </div>
                <Switch checked={!!security?.required} disabled={busy !== null || (!security?.required && !factors.length)} onCheckedChange={(v) => void setRequired(v)} aria-label={t('requireTitle')} />
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
