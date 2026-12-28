'use client';

import { useState } from 'react';
import { Check, Loader2, Pencil, Phone, Pin, PinOff, Plus, StickyNote, Target, Trash2, X } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { canSendMessages, hasMinRole } from '@/lib/auth/roles';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import type { CustomerNote, NoteSource } from '@/lib/customer/core';
import { api, memberName } from '@/components/leads/shared';
import { customerChanged, useCustomer, useMembers } from './use-customer';

const SOURCE_ICON: Record<NoteSource, typeof StickyNote> = { chat: StickyNote, lead: Target, call: Phone };

/**
 * The customer's notes: the same list in the chat panel, the contact page
 * and the lead drawer. Pinned first; pin any note; edit or delete your own
 * (admins: any).
 */
export function CustomerNotes({
  contactId,
  leadId,
  hideSources,
  className,
  listClassName,
  showCount,
}: {
  contactId: string;
  leadId?: string | null;
  hideSources?: NoteSource[];
  className?: string;
  /** Classes for the box holding the notes (e.g. a max height that scrolls). */
  listClassName?: string;
  /** Show "N notes" above the list. */
  showCount?: boolean;
}) {
  const t = useTranslations('Customer.notes');
  const dateLocale = getDateLocale(useLocale());
  const { accountRole, user } = useAuth();
  const me = user?.id ?? null;
  const canWrite = accountRole ? canSendMessages(accountRole) : false;
  const isAdmin = accountRole ? hasMinRole(accountRole, 'admin') : false;
  const members = useMembers();
  const { data } = useCustomer(contactId);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const notes = (data?.notes ?? []).filter((n) => !hideSources?.includes(n.source));

  const add = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try {
      await api(`/api/customers/${contactId}/notes`, { method: 'POST', body: JSON.stringify({ text, lead_id: leadId ?? null }) });
      setText('');
      customerChanged(contactId);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const patch = async (n: CustomerNote, body: Record<string, unknown>) => {
    try {
      await api(`/api/notes/${n.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setEditing(null);
      customerChanged(contactId);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const remove = async (n: CustomerNote) => {
    if (!window.confirm(t('confirmDelete'))) return;
    try {
      await api(`/api/notes/${n.id}`, { method: 'DELETE' });
      customerChanged(contactId);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <div className={cn('space-y-2', className)}>
      {canWrite && (
        <div className="flex gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void add();
            }}
            placeholder={t('placeholder')}
            rows={2}
            maxLength={5000}
            aria-label={t('placeholder')}
            className="flex-1 resize-none rounded-lg border border-border bg-muted px-3 py-2 text-xs text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
          />
          <Button size="sm" className="h-auto px-2" onClick={() => void add()} disabled={!text.trim() || saving} aria-label={t('add')} title={t('add')}>
            {saving ? <Loader2 className="size-3 animate-spin" /> : <Plus className="size-3" />}
          </Button>
        </div>
      )}
      {data === null ? (
        <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
      ) : notes.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">{t('empty')}</p>
      ) : (
        <>
        {showCount && <p className="px-1 text-[10px] text-muted-foreground">{t('count', { count: notes.length })}</p>}
        <div className={cn('space-y-2', listClassName)}>
        {notes.map((n) => {
          const Icon = SOURCE_ICON[n.source] ?? StickyNote;
          const mine = n.user_id === me || isAdmin;
          return (
            <div key={n.id} className={cn('group rounded-lg px-3 py-2', n.pinned ? 'border border-amber-500/40 bg-amber-500/5' : 'bg-muted')}>
              {editing?.id === n.id ? (
                <div className="space-y-1.5">
                  <textarea
                    value={editing.text}
                    onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                    rows={3}
                    maxLength={5000}
                    aria-label={t('edit')}
                    className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 text-xs outline-none focus:border-primary/50"
                  />
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(null)} aria-label={t('cancel')}>
                      <X className="size-3.5" />
                    </Button>
                    <Button size="icon-sm" disabled={!editing.text.trim()} onClick={() => void patch(n, { text: editing.text })} aria-label={t('save')}>
                      <Check className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap text-xs text-foreground/90">{n.note_text}</p>
                  <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                    <Icon className="size-3 shrink-0" aria-label={t(`source_${n.source}`)} />
                    <span className="truncate">
                      {(n.user_id === me ? t('you') : memberName(members, n.user_id)) ?? t('teammate')} · {formatDistanceToNow(new Date(n.created_at), { addSuffix: true, locale: dateLocale })}
                      {n.updated_at ? ` · ${t('edited')}` : ''}
                    </span>
                    {canWrite && (
                      <span className="ml-auto flex shrink-0 gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                        <button type="button" className="rounded p-0.5 hover:bg-background" onClick={() => void patch(n, { pinned: !n.pinned })} aria-label={n.pinned ? t('unpin') : t('pin')} title={n.pinned ? t('unpin') : t('pin')}>
                          {n.pinned ? <PinOff className="size-3" /> : <Pin className="size-3" />}
                        </button>
                        {mine && (
                          <>
                            <button type="button" className="rounded p-0.5 hover:bg-background" onClick={() => setEditing({ id: n.id, text: n.note_text })} aria-label={t('edit')} title={t('edit')}>
                              <Pencil className="size-3" />
                            </button>
                            <button type="button" className="rounded p-0.5 hover:bg-background hover:text-destructive" onClick={() => void remove(n)} aria-label={t('delete')} title={t('delete')}>
                              <Trash2 className="size-3" />
                            </button>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
        </div>
        </>
      )}
    </div>
  );
}
