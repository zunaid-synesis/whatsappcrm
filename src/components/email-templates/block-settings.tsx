'use client';

import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, ImageUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { FONTS, SOCIAL_NETWORKS, type Align, type Block, type Cell, type Design, type SocialNetwork } from '@/lib/email-templates/core';
import { insertAt, PlaceholderMenu } from './placeholder-menu';

const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

function ColorField({ label, value, onChange, allowEmpty }: { label: string; value: string; onChange: (v: string) => void; allowEmpty?: boolean }) {
  const t = useTranslations('EmailTemplates');
  return (
    <Field label={label}>
      <div className="flex items-center gap-1">
        <input type="color" aria-label={label} value={value || '#ffffff'} onChange={(e) => onChange(e.target.value)} className="h-9 w-10 shrink-0 cursor-pointer rounded border border-input bg-background p-0.5" />
        <Input value={value} maxLength={7} placeholder={allowEmpty ? t('none') : '#000000'} onChange={(e) => onChange(e.target.value.trim())} className="font-mono text-xs" />
        {allowEmpty && value && (
          <Button variant="ghost" size="icon-sm" aria-label={t('clearColor')} onClick={() => onChange('')}>
            <X className="size-4" />
          </Button>
        )}
      </div>
    </Field>
  );
}

function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <Field label={label}>
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || 0)))} />
    </Field>
  );
}

function AlignField({ value, onChange }: { value: Align; onChange: (v: Align) => void }) {
  const t = useTranslations('EmailTemplates');
  return (
    <Field label={t('align')}>
      <div className="flex gap-1">
        {(['left', 'center', 'right'] as const).map((a) => (
          <Button key={a} type="button" size="sm" variant={value === a ? 'default' : 'outline'} className="flex-1" aria-pressed={value === a} onClick={() => onChange(a)}>
            {t(`align_${a}`)}
          </Button>
        ))}
      </div>
    </Field>
  );
}

/** Upload a picture and hand back its address. */
export function ImageUpload({ onUrl, disabled }: { onUrl: (url: string) => void; disabled?: boolean }) {
  const t = useTranslations('EmailTemplates');
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/email/templates/images', { method: 'POST', body: form });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? t('uploadFailed'));
      onUrl(data.url);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      <Button type="button" variant="outline" size="sm" disabled={busy || disabled} onClick={() => input.current?.click()}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ImageUp className="size-4" />} {t('upload')}
      </Button>
    </>
  );
}

/** A text box with "Insert field" that puts the placeholder at the cursor. */
function TextWithFields({ label, value, rows, max, onChange, hint }: { label: string; value: string; rows?: number; max: number; onChange: (v: string) => void; hint?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs">{label}</Label>
        <PlaceholderMenu onPick={(tok) => onChange(insertAt(ref.current, value, tok))} />
      </div>
      <Textarea ref={ref} rows={rows ?? 5} maxLength={max} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Settings for the picked block (right-hand panel). */
export function BlockSettings({
  block,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
  first,
  last,
}: {
  block: Block;
  onChange: (b: Block) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  first: boolean;
  last: boolean;
}) {
  const t = useTranslations('EmailTemplates');
  const set = (patch: Partial<Block>) => onChange({ ...block, ...patch } as Block);
  const setCell = (i: number, patch: Partial<Cell>) => block.type === 'columns' && set({ cells: block.cells.map((c, j) => (j === i ? { ...c, ...patch } : c)) } as Partial<Block>);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t(`block_${block.type}`)}</h3>
        <div className="flex gap-0.5">
          <Button variant="ghost" size="icon-sm" aria-label={t('moveUp')} disabled={first} onClick={() => onMove(-1)}>
            <ArrowUp className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t('moveDown')} disabled={last} onClick={() => onMove(1)}>
            <ArrowDown className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t('duplicateBlock')} onClick={onDuplicate}>
            <Copy className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={t('deleteBlock')} onClick={onDelete}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      {block.type === 'heading' && (
        <>
          <TextWithFields label={t('text')} rows={2} max={500} value={block.text} onChange={(v) => set({ text: v })} />
          <Field label={t('level')}>
            <select className={selectCls} value={block.level} onChange={(e) => set({ level: Number(e.target.value) as 1 | 2 | 3 })}>
              {[1, 2, 3].map((l) => (
                <option key={l} value={l}>
                  {t('levelN', { n: l })}
                </option>
              ))}
            </select>
          </Field>
          <AlignField value={block.align} onChange={(v) => set({ align: v })} />
          <ColorField label={t('textColor')} value={block.color} allowEmpty onChange={(v) => set({ color: v })} />
        </>
      )}

      {block.type === 'text' && (
        <>
          <TextWithFields label={t('text')} rows={8} max={20000} value={block.text} onChange={(v) => set({ text: v })} hint={t('textHint')} />
          <AlignField value={block.align} onChange={(v) => set({ align: v })} />
          <NumberField label={t('fontSize')} value={block.size} min={10} max={28} onChange={(v) => set({ size: v })} />
          <ColorField label={t('textColor')} value={block.color} allowEmpty onChange={(v) => set({ color: v })} />
        </>
      )}

      {block.type === 'image' && (
        <>
          <Field label={t('imageUrl')}>
            <div className="flex gap-1">
              <Input value={block.src} placeholder="https://" onChange={(e) => set({ src: e.target.value.trim() })} />
              <ImageUpload onUrl={(url) => set({ src: url })} />
            </div>
          </Field>
          <Field label={t('altText')}>
            <Input value={block.alt} maxLength={300} onChange={(e) => set({ alt: e.target.value })} />
          </Field>
          <Field label={t('linkTo')}>
            <Input value={block.href} placeholder="https://" onChange={(e) => set({ href: e.target.value.trim() })} />
          </Field>
          <NumberField label={t('widthPct')} value={block.width} min={10} max={100} onChange={(v) => set({ width: v })} />
          <AlignField value={block.align} onChange={(v) => set({ align: v })} />
        </>
      )}

      {block.type === 'button' && (
        <>
          <Field label={t('buttonText')}>
            <Input value={block.label} maxLength={120} onChange={(e) => set({ label: e.target.value })} />
          </Field>
          <Field label={t('linkTo')}>
            <Input value={block.href} placeholder="https://" onChange={(e) => set({ href: e.target.value.trim() })} />
          </Field>
          <AlignField value={block.align} onChange={(v) => set({ align: v })} />
          <div className="grid grid-cols-2 gap-2">
            <ColorField label={t('buttonColor')} value={block.color} onChange={(v) => set({ color: v })} />
            <ColorField label={t('textColor')} value={block.text_color} onChange={(v) => set({ text_color: v })} />
          </div>
          <NumberField label={t('radius')} value={block.radius} min={0} max={40} onChange={(v) => set({ radius: v })} />
          <label className="flex items-center justify-between gap-2 text-sm">
            {t('fullWidth')}
            <Switch checked={block.full} onCheckedChange={(v) => set({ full: v })} />
          </label>
        </>
      )}

      {block.type === 'divider' && (
        <>
          <ColorField label={t('lineColor')} value={block.color} onChange={(v) => set({ color: v })} />
          <NumberField label={t('thickness')} value={block.thickness} min={1} max={8} onChange={(v) => set({ thickness: v })} />
        </>
      )}

      {block.type === 'spacer' && <NumberField label={t('height')} value={block.height} min={4} max={200} onChange={(v) => set({ height: v })} />}

      {block.type === 'columns' && (
        <>
          <Field label={t('columnCount')}>
            <select
              className={selectCls}
              value={block.cells.length}
              onChange={(e) => {
                const n = Number(e.target.value);
                const cells = block.cells.slice(0, n);
                while (cells.length < n) cells.push({ src: '', alt: '', title: '', text: '', label: '', href: '' });
                set({ cells } as Partial<Block>);
              }}
            >
              <option value={2}>2</option>
              <option value={3}>3</option>
            </select>
          </Field>
          {block.cells.map((c, i) => (
            <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
              <legend className="px-1 text-xs font-medium">{t('columnN', { n: i + 1 })}</legend>
              <Field label={t('imageUrl')}>
                <div className="flex gap-1">
                  <Input value={c.src} placeholder="https://" onChange={(e) => setCell(i, { src: e.target.value.trim() })} />
                  <ImageUpload onUrl={(url) => setCell(i, { src: url })} />
                </div>
              </Field>
              <Field label={t('title')}>
                <Input value={c.title} maxLength={200} onChange={(e) => setCell(i, { title: e.target.value })} />
              </Field>
              <Field label={t('text')}>
                <Textarea rows={3} maxLength={3000} value={c.text} onChange={(e) => setCell(i, { text: e.target.value })} />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label={t('buttonText')}>
                  <Input value={c.label} maxLength={120} onChange={(e) => setCell(i, { label: e.target.value })} />
                </Field>
                <Field label={t('linkTo')}>
                  <Input value={c.href} placeholder="https://" onChange={(e) => setCell(i, { href: e.target.value.trim() })} />
                </Field>
              </div>
            </fieldset>
          ))}
        </>
      )}

      {block.type === 'social' && (
        <>
          {block.links.map((l, i) => (
            <div key={i} className="flex items-center gap-1">
              <select
                className={`${selectCls} w-32`}
                aria-label={t('network')}
                value={l.network}
                onChange={(e) => set({ links: block.links.map((x, j) => (j === i ? { ...x, network: e.target.value as SocialNetwork } : x)) } as Partial<Block>)}
              >
                {SOCIAL_NETWORKS.map((n) => (
                  <option key={n} value={n}>
                    {t(`social_${n}`)}
                  </option>
                ))}
              </select>
              <Input value={l.url} placeholder="https://" aria-label={t('linkTo')} onChange={(e) => set({ links: block.links.map((x, j) => (j === i ? { ...x, url: e.target.value.trim() } : x)) } as Partial<Block>)} />
              <Button variant="ghost" size="icon-sm" aria-label={t('removeLink')} onClick={() => set({ links: block.links.filter((_, j) => j !== i) } as Partial<Block>)}>
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <Button variant="outline" size="sm" disabled={block.links.length >= 8} onClick={() => set({ links: [...block.links, { network: 'website', url: 'https://' }] } as Partial<Block>)}>
            <Plus className="size-4" /> {t('addLink')}
          </Button>
          <AlignField value={block.align} onChange={(v) => set({ align: v })} />
        </>
      )}

      {block.type === 'footer' && (
        <>
          <TextWithFields label={t('text')} rows={4} max={3000} value={block.text} onChange={(v) => set({ text: v })} hint={t('footerHint')} />
          <AlignField value={block.align} onChange={(v) => set({ align: v })} />
        </>
      )}

      {block.type === 'html' && (
        <Field label={t('htmlCode')}>
          <Textarea rows={10} spellCheck={false} className="font-mono text-xs" maxLength={200000} value={block.html} onChange={(e) => set({ html: e.target.value })} />
          <p className="text-xs text-muted-foreground">{block.raw ? t('htmlRawHint') : t('htmlHint')}</p>
        </Field>
      )}

      {!(block.type === 'html' && block.raw) && (
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-xs font-medium text-muted-foreground">{t('spacing')}</p>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label={t('padTopBottom')} value={block.pad_y} min={0} max={80} onChange={(v) => set({ pad_y: v })} />
            <NumberField label={t('padSides')} value={block.pad_x} min={0} max={80} onChange={(v) => set({ pad_x: v })} />
          </div>
          <ColorField label={t('rowBackground')} value={block.bg} allowEmpty onChange={(v) => set({ bg: v })} />
        </div>
      )}
    </div>
  );
}

/** Whole-email settings (shown when no block is picked). */
export function DesignSettings({ design, onChange }: { design: Design; onChange: (d: Design) => void }) {
  const t = useTranslations('EmailTemplates');
  const set = (patch: Partial<Design>) => onChange({ ...design, ...patch });
  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold">{t('emailSettings')}</h3>
      <NumberField label={t('emailWidth')} value={design.width} min={320} max={900} onChange={(v) => set({ width: v })} />
      <Field label={t('font')}>
        <select className={selectCls} value={design.font} onChange={(e) => set({ font: e.target.value })}>
          {FONTS.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f.split(',')[0].replace(/'/g, '')}
            </option>
          ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <ColorField label={t('outerBackground')} value={design.background} onChange={(v) => set({ background: v })} />
        <ColorField label={t('contentBackground')} value={design.content_bg} onChange={(v) => set({ content_bg: v })} />
        <ColorField label={t('textColor')} value={design.text_color} onChange={(v) => set({ text_color: v })} />
        <ColorField label={t('linkColor')} value={design.link_color} onChange={(v) => set({ link_color: v })} />
      </div>
      <p className="text-xs text-muted-foreground">{t('pickBlockHint')}</p>
    </div>
  );
}
