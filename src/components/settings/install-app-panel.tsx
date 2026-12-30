'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CheckCircle2, Download, Laptop, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useBranding } from '@/components/branding-provider';
import { useInstallApp } from '@/hooks/use-install-app';
import { InstallAppDialog } from '@/components/pwa/install-app-dialog';
import { INSTALL_DISMISS_KEY } from '@/components/pwa/install-prompt-banner';
import { SettingsPanelHead } from './settings-panel-head';

/** Settings → Install app: install on this device, and how to on others. */
export function InstallAppPanel() {
  const t = useTranslations('InstallApp');
  const { name } = useBranding();
  const { platform, install } = useInstallApp();
  const [help, setHelp] = useState(false);
  const go = async () => {
    if (platform === 'prompt') await install();
    else setHelp(true);
  };
  const remindAgain = () => {
    try {
      localStorage.removeItem(INSTALL_DISMISS_KEY);
    } catch {}
    toast.success(t('remindOn'));
  };
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('settingsTitle')} description={t('settingsDesc', { name })} />
      <div className="space-y-4">
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-base">{t('thisDevice')}</CardTitle>
            <CardDescription>{platform === 'installed' ? t('installedHere', { name }) : t('notInstalledHere')}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            {platform === 'installed' ? (
              <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-4" /> {t('installed')}
              </p>
            ) : (
              <>
                <Button onClick={() => void go()}>
                  <Download className="size-4" /> {t('title', { name })}
                </Button>
                <Button variant="ghost" size="sm" onClick={remindAgain}>
                  {t('remindMe')}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-base">{t('otherDevices')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="flex gap-2">
              <Smartphone className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                <span className="font-medium">{t('phone')}</span> {t('iosStep1')} {t('iosStep2')} {t('androidStep')}
              </span>
            </p>
            <p className="flex gap-2">
              <Laptop className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                <span className="font-medium">{t('computer')}</span> {t('desktopStep1')} {t('desktopStep2')}
              </span>
            </p>
          </CardContent>
        </Card>
      </div>
      <InstallAppDialog open={help} onOpenChange={setHelp} platform={platform} />
    </section>
  );
}
