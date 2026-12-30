'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Download, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBranding } from '@/components/branding-provider';
import { useInstallApp } from '@/hooks/use-install-app';
import { InstallAppDialog } from './install-app-dialog';

export const INSTALL_DISMISS_KEY = 'wacrm:install-prompt-dismissed-at';
const QUIET_DAYS = 14;

/** "Not now" keeps it quiet for two weeks on this device. */
export function installPromptDue(dismissedAt: string | null, now = Date.now()): boolean {
  const at = Number(dismissedAt);
  return !dismissedAt || !Number.isFinite(at) || now - at > QUIET_DAYS * 86_400_000;
}

/** Offer to install the app on this phone or computer, if it isn't already. */
export function InstallPromptBanner() {
  const t = useTranslations('InstallApp');
  const { name } = useBranding();
  const pathname = usePathname();
  const { platform, install } = useInstallApp();
  const [due, setDue] = useState(false);
  const [help, setHelp] = useState(false);

  useEffect(() => {
    // Wait a little so it doesn't greet people the moment the page opens.
    const id = window.setTimeout(() => {
      try {
        setDue(installPromptDue(localStorage.getItem(INSTALL_DISMISS_KEY)));
      } catch {
        setDue(false);
      }
    }, 8000);
    return () => window.clearTimeout(id);
  }, []);

  // The inbox has its own push-notification offer; settings has the full page.
  if (!due || platform === 'installed' || pathname.startsWith('/inbox') || pathname.startsWith('/settings')) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
    } catch {}
    setDue(false);
  };
  const go = async () => {
    if (platform === 'prompt') {
      if (await install()) setDue(false);
    } else setHelp(true);
  };
  return (
    <>
      <div role="dialog" aria-label={t('promptTitle', { name })} className="fixed inset-x-3 bottom-3 z-40 flex items-center gap-3 rounded-xl border border-border bg-popover p-3 shadow-lg sm:left-auto sm:right-4 sm:bottom-4 sm:max-w-sm">
        <Download className="size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t('promptTitle', { name })}</p>
          <p className="text-xs text-muted-foreground">{t('promptBody')}</p>
        </div>
        <Button size="sm" onClick={() => void go()}>
          {t('install')}
        </Button>
        <button type="button" onClick={dismiss} aria-label={t('notNow')} className="rounded p-1 text-muted-foreground hover:bg-muted">
          <X className="size-4" />
        </button>
      </div>
      <InstallAppDialog open={help} onOpenChange={setHelp} platform={platform} />
    </>
  );
}
