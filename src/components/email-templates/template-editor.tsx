'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Code2,
  Columns2,
  Eye,
  GripVertical,
  Heading,
  Image as ImageIcon,
  Loader2,
  Minus,
  MousePointerClick,
  Monitor,
  MoveVertical,
  Palette,
  Save,
  Send,
  Share2,
  Smartphone,
  Type,
  FileCode,
  AlignEndHorizontal,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { DndContext, PointerSensor, closestCenter, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/components/leads/shared';
import { cn } from '@/lib/utils';
import {
  BLOCK_TYPES,
  MAX_BLOCKS,
  blockId,
  htmlToDesign,
  newBlock,
  normalizeDesign,
  renderBlock,
  renderDesign,
  type Block,
  type BlockType,
  type Design,
} from '@/lib/email-templates/core';
import { BlockSettings, DesignSettings } from './block-settings';
import { HtmlFrame } from './html-frame';
import { insertAt, PlaceholderMenu } from './placeholder-menu';

interface Loaded {
  template: { id: string; name: string; subject: string; mode: 'design' | 'html'; design: Design; html: string; updated_at: string };
  canManage: boolean;
}
type View = 'design' | 'html' | 'preview';

const ICONS: Record<BlockType, typeof Type> = {
  heading: Heading,
  text: Type,
  image: ImageIcon,
  button: MousePointerClick,
  divider: Minus,
  spacer: MoveVertical,
  columns: Columns2,
  social: Share2,
  footer: AlignEndHorizontal,
  html: FileCode,
};

/** Email → Templates → one template: design view (drag blocks), HTML view, preview, test send. */
export function TemplateEditor({ id }: { id: string }) {
  const t = useTranslations('EmailTemplates');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [mode, setMode] = useState<'design' | 'html'>('design');
  const [design, setDesign] = useState<Design>(() => normalizeDesign({}));
  const [html, setHtml] = useState('');
  /** HTML view text while it's being edited (design mode); null = not edited. */
  const [htmlDraft, setHtmlDraft] = useState<string | null>(null);
  const [view, setView] = useState<View>('design');
  const [device, setDevice] = useState<'desktop' | 'phone'>('desktop');
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const subjectRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<Loaded>(`/api/email/templates/${id}`, { cache: 'no-store' })
      .then((r) => {
        setLoaded(r);
        setName(r.template.name);
        setSubject(r.template.subject);
        setMode(r.template.mode);
        setDesign(normalizeDesign(r.template.design));
        setHtml(r.template.html);
        setView(r.template.mode === 'html' ? 'html' : 'design');
      })
      .catch((err: Error) => toast.error(err.message));
  }, [id]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const touch = () => setDirty(true);
  const changeDesign = useCallback((d: Design) => {
    setDesign(d);
    setDirty(true);
  }, []);
  // Everything shown or saved is rendered from a cleaned copy (bad colours or links never reach the page).
  const safe = useMemo(() => normalizeDesign(design), [design]);
  const rendered = useMemo(() => renderDesign(safe), [safe]);
  const currentHtml = mode === 'html' ? html : (htmlDraft ?? rendered);

  /** Turn HTML view edits back into blocks; false if it can't (then the template stays HTML-only). */
  const applyHtmlDraft = (): { mode: 'design' | 'html'; design: Design; html: string } => {
    if (mode === 'html' || htmlDraft === null || htmlDraft === rendered) return { mode, design, html: mode === 'html' ? html : rendered };
    const r = htmlToDesign(htmlDraft, design);
    if (r.ok) {
      setDesign(r.design);
      setHtmlDraft(null);
      if (r.changed) toast.message(t('htmlBlocksMade', { count: r.changed }));
      return { mode: 'design', design: r.design, html: renderDesign(r.design) };
    }
    setMode('html');
    setHtml(htmlDraft);
    setHtmlDraft(null);
    toast.message(t('htmlOnlyNow'));
    return { mode: 'html', design, html: htmlDraft };
  };

  const switchView = (v: View) => {
    if (v === view) return;
    if (view === 'html') applyHtmlDraft();
    setView(v);
  };

  const save = async () => {
    const s = view === 'html' ? applyHtmlDraft() : { mode, design, html: mode === 'html' ? html : rendered };
    setBusy('save');
    try {
      await api(`/api/email/templates/${id}`, { method: 'PUT', body: JSON.stringify({ name, subject, mode: s.mode, design: s.design, html: s.html }) });
      setDirty(false);
      toast.success(t('saved'));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const sendTest = async () => {
    const s = view === 'html' ? applyHtmlDraft() : { mode, design, html };
    setBusy('test');
    try {
      const r = await api<{ to: string }>('/api/email/templates/test', { method: 'POST', body: JSON.stringify({ subject, mode: s.mode, design: s.design, html: s.html }) });
      toast.success(t('testSent', { to: r.to }));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const backToDesign = () => {
    if (!window.confirm(t('confirmBackToDesign'))) return;
    setMode('design');
    setHtmlDraft(null);
    setView('design');
    touch();
  };

  // Blocks
  const idx = design.blocks.findIndex((b) => b.id === selected);
  const sel = idx >= 0 ? design.blocks[idx] : null;
  const addBlock = (type: BlockType, at?: number) => {
    if (design.blocks.length >= MAX_BLOCKS) return toast.error(t('tooManyBlocks', { max: MAX_BLOCKS }));
    const b = newBlock(type);
    const blocks = [...design.blocks];
    const pos = at ?? (idx >= 0 ? idx + 1 : blocks.length);
    blocks.splice(pos, 0, b);
    changeDesign({ ...design, blocks });
    setSelected(b.id);
  };
  const updateBlock = (b: Block) => changeDesign({ ...design, blocks: design.blocks.map((x) => (x.id === b.id ? b : x)) });
  const moveBlock = (dir: -1 | 1) => idx >= 0 && changeDesign({ ...design, blocks: arrayMove(design.blocks, idx, idx + dir) });
  const duplicateBlock = () => {
    if (!sel) return;
    const copy = { ...structuredClone(sel), id: blockId() };
    const blocks = [...design.blocks];
    blocks.splice(idx + 1, 0, copy);
    changeDesign({ ...design, blocks });
    setSelected(copy.id);
  };
  const deleteBlock = () => {
    if (!sel) return;
    changeDesign({ ...design, blocks: design.blocks.filter((b) => b.id !== sel.id) });
    setSelected(null);
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragEnd = (e: DragEndEvent) => {
    const active = String(e.active.id);
    const over = e.over ? String(e.over.id) : null;
    if (active.startsWith('new:')) {
      if (!over) return;
      const at = over === 'canvas-end' ? design.blocks.length : Math.max(0, design.blocks.findIndex((b) => b.id === over));
      addBlock(active.slice(4) as BlockType, at);
      return;
    }
    if (!over || active === over) return;
    const from = design.blocks.findIndex((b) => b.id === active);
    const to = over === 'canvas-end' ? design.blocks.length - 1 : design.blocks.findIndex((b) => b.id === over);
    if (from >= 0 && to >= 0) changeDesign({ ...design, blocks: arrayMove(design.blocks, from, to) });
  };

  if (!loaded) return <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />;
  const readOnly = !loaded.canManage;

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[520px] flex-col gap-3">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/email/templates" className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })} aria-label={t('back')}>
          <ArrowLeft className="size-4" />
        </Link>
        <Input
          className="h-9 w-56 font-semibold"
          value={name}
          maxLength={120}
          aria-label={t('name')}
          disabled={readOnly}
          onChange={(e) => {
            setName(e.target.value);
            touch();
          }}
        />
        <div className="flex min-w-64 flex-1 items-center gap-1">
          <Input
            ref={subjectRef}
            className="h-9"
            value={subject}
            maxLength={500}
            placeholder={t('subject')}
            aria-label={t('subject')}
            disabled={readOnly}
            onChange={(e) => {
              setSubject(e.target.value);
              touch();
            }}
          />
          <PlaceholderMenu
            disabled={readOnly}
            onPick={(tok) => {
              setSubject((s) => insertAt(subjectRef.current, s, tok));
              touch();
            }}
          />
        </div>
        <div className="flex rounded-md border border-border p-0.5" role="tablist" aria-label={t('views')}>
          {(
            [
              ['design', Palette],
              ['html', Code2],
              ['preview', Eye],
            ] as const
          ).map(([v, Icon]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => switchView(v)}
              className={cn('inline-flex items-center gap-1 rounded px-2.5 py-1 text-sm', view === v ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
            >
              <Icon className="size-4" /> {t(`view_${v}`)}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" disabled={busy === 'test'} onClick={() => void sendTest()}>
          {busy === 'test' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t('sendTest')}
        </Button>
        {!readOnly && (
          <Button size="sm" disabled={busy === 'save' || !name.trim()} onClick={() => void save()}>
            {busy === 'save' ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {dirty ? t('save') : t('savedShort')}
          </Button>
        )}
      </div>
      {readOnly && <p className="text-xs text-muted-foreground">{t('readOnly')}</p>}

      {/* Design view */}
      {view === 'design' &&
        (mode === 'html' ? (
          <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            <p>{t('htmlOnlyNote')}</p>
            {!readOnly && (
              <Button variant="outline" size="sm" className="mt-3" onClick={backToDesign}>
                {t('backToDesign')}
              </Button>
            )}
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[180px_minmax(0,1fr)_300px]">
              {/* Palette */}
              {!readOnly && (
                <div className="overflow-y-auto rounded-xl border border-border bg-card p-2">
                  <p className="mb-2 px-1 text-xs font-medium text-muted-foreground">{t('blocks')}</p>
                  <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-1">
                    {BLOCK_TYPES.map((type) => (
                      <PaletteItem key={type} type={type} label={t(`block_${type}`)} onAdd={() => addBlock(type)} />
                    ))}
                  </div>
                  <p className="mt-2 px-1 text-[11px] text-muted-foreground">{t('paletteHint')}</p>
                </div>
              )}

              {/* Canvas */}
              <div className="min-h-0 overflow-y-auto rounded-xl border border-border p-4" style={{ background: design.background }} onClick={() => setSelected(null)}>
                <div className="mx-auto" style={{ width: design.width, maxWidth: '100%', background: design.content_bg }}>
                  <SortableContext items={design.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                    {design.blocks.map((b) => (
                      <CanvasBlock key={b.id} block={safe.blocks.find((x) => x.id === b.id) ?? b} design={safe} selected={b.id === selected} readOnly={readOnly} onSelect={() => setSelected(b.id)} label={t(`block_${b.type}`)} />
                    ))}
                  </SortableContext>
                  <CanvasEnd empty={!design.blocks.length} label={t('dropHere')} />
                </div>
              </div>

              {/* Settings */}
              {!readOnly && (
                <div className="min-h-0 overflow-y-auto rounded-xl border border-border bg-card p-3">
                  {sel ? (
                    <BlockSettings block={sel} onChange={updateBlock} onMove={moveBlock} onDuplicate={duplicateBlock} onDelete={deleteBlock} first={idx === 0} last={idx === design.blocks.length - 1} />
                  ) : (
                    <DesignSettings design={design} onChange={changeDesign} />
                  )}
                </div>
              )}
            </div>
          </DndContext>
        ))}

      {/* HTML view */}
      {view === 'html' && (
        <div className="flex min-h-0 flex-1 flex-col gap-1">
          <Textarea
            spellCheck={false}
            aria-label={t('htmlCode')}
            className="min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed"
            value={currentHtml}
            readOnly={readOnly}
            maxLength={500000}
            onChange={(e) => {
              if (mode === 'html') setHtml(e.target.value);
              else setHtmlDraft(e.target.value);
              touch();
            }}
          />
          <p className="text-xs text-muted-foreground">{mode === 'html' ? t('htmlModeHint') : t('htmlViewHint')}</p>
        </div>
      )}

      {/* Preview */}
      {view === 'preview' && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex items-center justify-center gap-1">
            <Button size="sm" variant={device === 'desktop' ? 'default' : 'outline'} onClick={() => setDevice('desktop')}>
              <Monitor className="size-4" /> {t('desktop')}
            </Button>
            <Button size="sm" variant={device === 'phone' ? 'default' : 'outline'} onClick={() => setDevice('phone')}>
              <Smartphone className="size-4" /> {t('phone')}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-border bg-muted/40 p-4">
            <div className={cn('mx-auto overflow-hidden rounded-lg shadow-sm', device === 'phone' && 'rounded-[24px] border-8 border-neutral-800')} style={{ width: device === 'phone' ? 375 : '100%' }}>
              <HtmlFrame key={`${device}-${currentHtml.length}`} html={mode === 'html' ? html : renderDesign(safe, '', { send: true })} title={t('view_preview')} />
            </div>
          </div>
          <p className="text-center text-xs text-muted-foreground">{t('previewHint')}</p>
        </div>
      )}
    </div>
  );
}

function PaletteItem({ type, label, onAdd }: { type: BlockType; label: string; onAdd: () => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `new:${type}` });
  const Icon = ICONS[type];
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={onAdd}
      style={transform ? { transform: CSS.Translate.toString(transform), zIndex: 50 } : undefined}
      className={cn('flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5 text-left text-sm hover:border-primary/50 hover:bg-muted', isDragging && 'opacity-70 shadow-lg')}
      {...attributes}
      {...listeners}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" /> {label}
    </button>
  );
}

function CanvasBlock({ block, design, selected, readOnly, onSelect, label }: { block: Block; design: Design; selected: boolean; readOnly: boolean; onSelect: () => void; label: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver } = useSortable({ id: block.id, disabled: readOnly });
  // Our own blocks are built from escaped text and checked links, so they're safe to show here.
  // HTML blocks are someone's code: they go in a sandboxed frame.
  const isHtml = block.type === 'html';
  const own = useMemo(() => (isHtml ? '' : renderBlock(block, design)), [block, design, isHtml]);
  const frame = useMemo(() => (isHtml ? renderDesign({ ...design, blocks: [block] }) : ''), [block, design, isHtml]);
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      className={cn('group relative cursor-pointer outline-offset-[-2px]', selected ? 'outline outline-2 outline-primary' : 'hover:outline hover:outline-1 hover:outline-primary/40', isDragging && 'z-10 opacity-60', isOver && 'border-t-2 border-primary')}
    >
      {!readOnly && (
        <span className="absolute left-1 top-1 z-10 hidden items-center gap-0.5 rounded bg-primary px-1 py-0.5 text-[10px] text-primary-foreground group-hover:flex" {...attributes} {...listeners}>
          <GripVertical className="size-3" /> {label}
        </span>
      )}
      {isHtml ? (
        <div className="pointer-events-none">
          <HtmlFrame html={frame} title={label} maxHeight={600} />
        </div>
      ) : (
        <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: 'collapse' }} className="pointer-events-none">
          <tbody dangerouslySetInnerHTML={{ __html: own }} />
        </table>
      )}
    </div>
  );
}

function CanvasEnd({ empty, label }: { empty: boolean; label: string }) {
  const { setNodeRef, isOver } = useDroppable({ id: 'canvas-end' });
  return (
    <div ref={setNodeRef} className={cn('flex items-center justify-center text-xs text-muted-foreground', empty ? 'h-40 border-2 border-dashed border-border' : 'h-10', isOver && 'bg-primary/10')}>
      {empty || isOver ? label : null}
    </div>
  );
}
