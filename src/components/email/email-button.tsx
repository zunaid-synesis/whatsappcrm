'use client';

import { useState } from 'react';
import { Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { useCan } from '@/hooks/use-can';
import { EmailComposeDialog, type ComposeTarget } from './email-compose-dialog';
import { useEmailSetup } from './use-email';

/**
 * "Email" button for a contact. Hidden until email is set up; disabled
 * (with a hint) when the contact has no email address.
 */
export function EmailButton({
  contactId,
  email,
  name,
  leadId,
  size = 'sm',
  variant = 'outline',
  label = true,
}: {
  contactId: string;
  email: string | null | undefined;
  name?: string | null;
  leadId?: string | null;
  size?: 'sm' | 'icon-sm';
  variant?: 'outline' | 'ghost';
  label?: boolean;
}) {
  const t = useTranslations('Email');
  const setup = useEmailSetup();
  const canSend = useCan('send-messages');
  const [target, setTarget] = useState<ComposeTarget | null>(null);
  if (!setup?.configured || !canSend) return null;
  const address = (email ?? '').trim();
  return (
    <>
      <Button
        variant={variant}
        size={label ? 'sm' : size}
        disabled={!address}
        title={address ? t('sendTo', { to: address }) : t('noAddress')}
        aria-label={t('send')}
        onClick={() => setTarget({ contactId, email: address, name, leadId })}
      >
        <Mail className="size-4" />
        {label && t('send')}
      </Button>
      <EmailComposeDialog target={target} onClose={() => setTarget(null)} />
    </>
  );
}
