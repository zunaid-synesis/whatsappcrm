'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

export function UnsubscribeButton({ token }: { token: string }) {
  const t = useTranslations('Unsubscribe');
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  if (state === 'done') return <p className="text-sm font-medium">{t('done')}</p>;
  return (
    <div className="space-y-2">
      <Button
        className="w-full"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy');
          const res = await fetch('/api/email/unsubscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: token }) }).catch(() => null);
          setState(res?.ok ? 'done' : 'error');
        }}
      >
        {state === 'busy' && <Loader2 className="size-4 animate-spin" />} {t('confirm')}
      </Button>
      {state === 'error' && <p className="text-xs text-red-600">{t('failed')}</p>}
    </div>
  );
}
