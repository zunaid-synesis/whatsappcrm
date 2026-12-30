'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LogOut, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TwoStepCard } from '@/components/settings/two-step-card';
import { createClient } from '@/lib/supabase/client';

/**
 * When the account requires two-step sign-in and this person hasn't set
 * it up, show setup instead of the app (the data rules hide everything
 * until then anyway).
 */
export function TwoStepGate({ children }: { children: React.ReactNode }) {
  const t = useTranslations('TwoStep');
  const [blocked, setBlocked] = useState(false);

  const check = useCallback(async () => {
    try {
      const r = await fetch('/api/account/security', { cache: 'no-store' });
      if (!r.ok) return;
      const d = (await r.json()) as { required: boolean; enrolled: boolean };
      setBlocked(d.required && !d.enrolled);
      return d;
    } catch {
      return undefined;
    }
  }, []);
  useEffect(() => {
    // One check per visit; the result arrives after the fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void check();
  }, [check]);

  if (!blocked) return <>{children}</>;
  const afterChange = async () => {
    const d = await check();
    if (d && d.enrolled) window.location.reload();
  };
  const signOut = async () => {
    await createClient().auth.signOut();
    window.location.href = '/login';
  };
  return (
    <div className="flex min-h-dvh items-center justify-center overflow-y-auto bg-background p-4">
      <div className="w-full max-w-lg space-y-4">
        <div className="text-center">
          <ShieldCheck className="mx-auto mb-2 size-8 text-primary" />
          <h1 className="text-xl font-semibold">{t('requiredTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('requiredDesc')}</p>
        </div>
        <TwoStepCard onChange={() => void afterChange()} showRequireSwitch={false} />
        <Button variant="ghost" size="sm" className="w-full" onClick={() => void signOut()}>
          <LogOut className="size-4" /> {t('signOut')}
        </Button>
      </div>
    </div>
  );
}
