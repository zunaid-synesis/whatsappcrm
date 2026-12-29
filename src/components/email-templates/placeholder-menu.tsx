'use client';

import { Braces } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { TEMPLATE_PLACEHOLDERS } from '@/lib/email-templates/core';

/** "Insert field" menu: hands back {{contact.first_name|there}} and so on. */
export function PlaceholderMenu({ onPick, disabled }: { onPick: (token: string) => void; disabled?: boolean }) {
  const t = useTranslations('EmailTemplates');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled} className="inline-flex h-8 items-center gap-1 rounded-md border border-input bg-background px-2 text-xs hover:bg-muted disabled:opacity-50">
        <Braces className="size-3.5" /> {t('insertField')}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {TEMPLATE_PLACEHOLDERS.map((p) => (
          <DropdownMenuItem key={p} onClick={() => onPick(`{{${p}}}`)}>
            {t(`field_${p.split('|')[0].replace('.', '_')}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Put text at the cursor of an input or textarea and return the new value. */
export function insertAt(el: HTMLInputElement | HTMLTextAreaElement | null, value: string, token: string): string {
  if (!el) return value + token;
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? value.length;
  const next = value.slice(0, start) + token + value.slice(end);
  requestAnimationFrame(() => {
    el.focus();
    el.setSelectionRange(start + token.length, start + token.length);
  });
  return next;
}
