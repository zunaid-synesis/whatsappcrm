'use client';

import { useState } from 'react';
import { Loader2, PlayCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { api } from '@/components/leads/shared';

/** "Play recording": fetches a short-lived link, then shows an audio player. */
export function RecordingPlayer({ callId, autoLoad = false }: { callId: string; autoLoad?: boolean }) {
  const t = useTranslations('CallsPage');
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);

  const load = async () => {
    setBusy(true);
    try {
      const r = await api<{ url: string }>(`/api/calls/${callId}/recording`, { cache: 'no-store' });
      setUrl(r.url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (autoLoad && !asked) {
    setAsked(true);
    void load();
  }

  if (url)
    return <audio controls autoPlay={!autoLoad} src={url} className="h-9 w-full max-w-md" preload="metadata" />;
  return (
    <button type="button" disabled={busy} onClick={() => void load()} className="inline-flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-60">
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <PlayCircle className="size-3.5" />} {t('playRecording')}
    </button>
  );
}
