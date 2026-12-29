'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Delete, Loader2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CallButton } from '@/components/calling/call-button';
import { api } from '@/components/leads/shared';

interface Found {
  number: string;
  contact: { id: string; name: string | null; phone: string } | null;
  lead: { id: string; name: string | null } | null;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '+', '0', '#'];

/** CC6: keypad for calling a number that isn't in the CRM yet (or is). */
export function Dialer() {
  const t = useTranslations('CallsPage');
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  // The lookup, with the number it was for: a newer number makes it stale.
  const [result, setResult] = useState<{ for: string; data: Found | null } | null>(null);
  const [saving, setSaving] = useState(false);

  const digits = number.replace(/[^\d+]/g, '');
  const ready = digits.replace('+', '').length >= 6;
  const found = result && result.for === digits ? result.data : null;
  const looking = ready && result?.for !== digits;
  useEffect(() => {
    if (!ready) return;
    const id = setTimeout(() => {
      api<Found>(`/api/calls/dial?number=${encodeURIComponent(digits)}`, { cache: 'no-store' })
        .then((data) => setResult({ for: digits, data }))
        .catch(() => setResult({ for: digits, data: null }));
    }, 350);
    return () => clearTimeout(id);
  }, [digits, ready]);

  const press = (k: string) => setNumber((n) => (k === '+' && n.length ? n : n + k).slice(0, 24));
  const save = async () => {
    setSaving(true);
    try {
      setResult({ for: digits, data: await api<Found>('/api/calls/dial', { method: 'POST', body: JSON.stringify({ number: digits, name }) }) });
      toast.success(t('contactSaved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-xs space-y-3">
      <div className="flex items-center gap-1">
        <Input
          value={number}
          inputMode="tel"
          autoFocus
          aria-label={t('number')}
          placeholder={t('numberPlaceholder')}
          className="h-12 text-center font-mono text-xl tracking-wide"
          onChange={(e) => setNumber(e.target.value.replace(/[^\d+\s()#-]/g, '').slice(0, 24))}
        />
        <Button variant="ghost" size="icon" aria-label={t('backspace')} disabled={!number} onClick={() => setNumber((n) => n.slice(0, -1))}>
          <Delete className="size-5" />
        </Button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => press(k)}
            className="h-14 rounded-xl border border-border bg-card font-mono text-xl font-medium transition-colors hover:bg-muted active:bg-muted/70"
          >
            {k}
          </button>
        ))}
      </div>
      <div className="min-h-20 space-y-2 text-center">
        {looking && <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />}
        {found?.contact ? (
          <>
            <p className="text-sm">
              {found.lead ? (
                <Link href={`/leads/${found.lead.id}/call`} className="font-medium text-primary hover:underline">
                  {found.lead.name || found.contact.name || found.contact.phone}
                </Link>
              ) : (
                <span className="font-medium">{found.contact.name || t('knownContact')}</span>
              )}
              <span className="text-muted-foreground"> · {found.lead ? t('isLead') : t('isContact')}</span>
            </p>
            <CallButton key={found.contact.id} contactId={found.contact.id} phone={found.contact.phone} leadId={found.lead?.id ?? null} variant="label" className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary/90" />
          </>
        ) : (
          found && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">{t('newNumber')}</p>
              <Input value={name} maxLength={120} placeholder={t('namePlaceholder')} onChange={(e) => setName(e.target.value)} />
              <Button className="w-full" disabled={saving} onClick={() => void save()}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />} {t('saveAndCall')}
              </Button>
            </div>
          )
        )}
      </div>
    </div>
  );
}
