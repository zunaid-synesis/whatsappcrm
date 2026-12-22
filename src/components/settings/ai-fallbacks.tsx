'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults';
import { MAX_AI_FALLBACKS, type AiProvider } from '@/lib/ai/types';

const MASKED_KEY = '••••••••••••••••';

/** One backup setup as edited in the form. */
export interface FallbackRow {
  /** Stable React key. */
  id: string;
  provider: AiProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  keyEdited: boolean;
  /** Index of the saved fallback this row came from (to keep its key). */
  storedIndex: number | null;
  /** Provider of the saved fallback, so switching back restores its key. */
  storedProvider: AiProvider | null;
}

/** Saved fallback as returned by GET /api/ai/config (no key). */
export interface StoredFallbackView {
  provider: AiProvider;
  model: string;
  base_url: string | null;
  has_key: boolean;
}

let nextId = 0;
const newId = () => `fb-${++nextId}`;

export function rowsFromStored(stored: StoredFallbackView[] | undefined): FallbackRow[] {
  return (stored ?? []).map((f, i) => ({
    id: newId(),
    provider: f.provider,
    model: f.model,
    baseUrl: f.base_url ?? '',
    apiKey: f.has_key ? MASKED_KEY : '',
    keyEdited: false,
    storedIndex: i,
    storedProvider: f.provider,
  }));
}

/** The request-body shape for POST /api/ai/config. */
export function rowsToPayload(rows: FallbackRow[]) {
  return rows.map((r) => ({
    provider: r.provider,
    model: r.model.trim(),
    base_url: r.provider === 'openai_compatible' ? r.baseUrl.trim() : null,
    api_key: r.keyEdited ? r.apiKey.trim() : undefined,
    stored_index: r.storedIndex ?? undefined,
  }));
}

const PROVIDER_OPTIONS: { value: AiProvider; label: string }[] = [
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic (Claude)' },
];

export function AiFallbacks({
  rows,
  onChange,
  disabled,
}: {
  rows: FallbackRow[];
  onChange: (rows: FallbackRow[]) => void;
  disabled: boolean;
}) {
  const t = useTranslations('Settings.aiConfig');
  const [testingId, setTestingId] = useState<string | null>(null);

  const update = (id: string, patch: Partial<FallbackRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const changeProvider = (row: FallbackRow, next: AiProvider) => {
    const patch: Partial<FallbackRow> = { provider: next };
    // Swap the model default unless a custom model was typed.
    const isDefault =
      !row.model.trim() || Object.values(AI_PROVIDER_DEFAULT_MODEL).includes(row.model);
    if (isDefault) patch.model = next === 'openai_compatible' ? '' : AI_PROVIDER_DEFAULT_MODEL[next];
    if (row.storedIndex !== null) {
      // A saved key only works for the provider it was saved with.
      if (next === row.storedProvider) {
        patch.apiKey = MASKED_KEY;
        patch.keyEdited = false;
      } else {
        patch.apiKey = '';
        patch.keyEdited = true;
      }
    }
    update(row.id, patch);
  };

  const addRow = () =>
    onChange([
      ...rows,
      {
        id: newId(),
        provider: 'gemini',
        model: AI_PROVIDER_DEFAULT_MODEL.gemini,
        baseUrl: '',
        apiKey: '',
        keyEdited: true,
        storedIndex: null,
        storedProvider: null,
      },
    ]);

  const testRow = async (row: FallbackRow) => {
    setTestingId(row.id);
    try {
      const res = await fetch('/api/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: row.provider,
          model: row.model.trim(),
          base_url: row.provider === 'openai_compatible' ? row.baseUrl.trim() : null,
          api_key: row.keyEdited ? row.apiKey.trim() : undefined,
          fallback_stored_index: row.keyEdited ? undefined : (row.storedIndex ?? undefined),
        }),
      });
      const data = await res.json();
      if (res.ok) toast.success(t('testSuccess'));
      else toast.error(data.error ?? t('testRejected'));
    } catch {
      toast.error(t('testNetworkError'));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="space-y-3 border-t pt-4">
      <div>
        <Label>{t('fallbacksTitle')}</Label>
        <p className="mt-1 text-xs text-muted-foreground">{t('fallbacksHint')}</p>
      </div>

      {rows.map((row, i) => (
        <div key={row.id} className="space-y-3 rounded-md border p-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">
              {t('fallbackLabel', { position: String(i + 1) })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
              disabled={disabled}
              aria-label={t('fallbackRemove')}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>{t('provider')}</Label>
              <Select
                value={row.provider}
                onValueChange={(v) => changeProvider(row, v as AiProvider)}
                disabled={disabled}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROVIDER_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                  <SelectItem value="openai_compatible">{t('providerOpenAiCompatible')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${row.id}-model`}>{t('model')}</Label>
              <Input
                id={`${row.id}-model`}
                value={row.model}
                onChange={(e) => update(row.id, { model: e.target.value })}
                placeholder={AI_PROVIDER_DEFAULT_MODEL[row.provider]}
                disabled={disabled}
              />
            </div>
            {row.provider === 'openai_compatible' && (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor={`${row.id}-base`}>{t('baseUrl')}</Label>
                <Input
                  id={`${row.id}-base`}
                  value={row.baseUrl}
                  onChange={(e) => update(row.id, { baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                  disabled={disabled}
                  autoComplete="off"
                />
              </div>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${row.id}-key`}>{t('apiKey')}</Label>
            <div className="flex gap-2">
              <Input
                id={`${row.id}-key`}
                className="flex-1"
                type="password"
                value={row.apiKey}
                onChange={(e) => update(row.id, { apiKey: e.target.value, keyEdited: true })}
                onFocus={() => {
                  if (!row.keyEdited) update(row.id, { apiKey: '', keyEdited: true });
                }}
                onBlur={() => {
                  // Clicked in and out without typing: keep the saved key.
                  if (
                    !row.apiKey.trim() &&
                    row.storedIndex !== null &&
                    row.provider === row.storedProvider
                  ) {
                    update(row.id, { apiKey: MASKED_KEY, keyEdited: false });
                  }
                }}
                disabled={disabled}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => testRow(row)}
                disabled={disabled || testingId !== null || !row.model.trim()}
              >
                {testingId === row.id ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                )}
                {t('testKey')}
              </Button>
            </div>
          </div>
        </div>
      ))}

      {rows.length < MAX_AI_FALLBACKS && (
        <Button type="button" variant="outline" size="sm" onClick={addRow} disabled={disabled}>
          <Plus className="mr-2 h-4 w-4" />
          {t('fallbackAdd')}
        </Button>
      )}
    </div>
  );
}
