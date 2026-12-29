/**
 * CC15 email templates: the block design, the email-safe HTML it turns into, and the way back from HTML to blocks.
 * Pure (used in the editor and on the server). Sanitising lives in ./sanitize (server).
 */

export const BLOCK_TYPES = ['heading', 'text', 'image', 'button', 'divider', 'spacer', 'columns', 'social', 'footer', 'html'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]
export type Align = 'left' | 'center' | 'right'

export interface BlockBase {
  id: string
  type: BlockType
  /** Space above and below, px. */
  pad_y: number
  /** Space left and right, px. */
  pad_x: number
  /** Row background ('' = none). */
  bg: string
}
export interface HeadingBlock extends BlockBase {
  type: 'heading'
  text: string
  level: 1 | 2 | 3
  align: Align
  color: string
}
export interface TextBlock extends BlockBase {
  type: 'text'
  /** Plain text: **bold**, *italic*, [words](https://link), blank line = new paragraph. */
  text: string
  align: Align
  color: string
  size: number
}
export interface ImageBlock extends BlockBase {
  type: 'image'
  src: string
  alt: string
  href: string
  /** Percent of the email width. */
  width: number
  align: Align
}
export interface ButtonBlock extends BlockBase {
  type: 'button'
  label: string
  href: string
  color: string
  text_color: string
  radius: number
  align: Align
  full: boolean
}
export interface DividerBlock extends BlockBase {
  type: 'divider'
  color: string
  thickness: number
}
export interface SpacerBlock extends BlockBase {
  type: 'spacer'
  height: number
}
export interface Cell {
  src: string
  alt: string
  title: string
  text: string
  label: string
  href: string
}
export interface ColumnsBlock extends BlockBase {
  type: 'columns'
  cells: Cell[]
}
export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'x', 'linkedin', 'youtube', 'tiktok', 'whatsapp', 'website'] as const
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number]
export interface SocialBlock extends BlockBase {
  type: 'social'
  links: { network: SocialNetwork; url: string }[]
  align: Align
}
export interface FooterBlock extends BlockBase {
  type: 'footer'
  text: string
  align: Align
}
export interface HtmlBlock extends BlockBase {
  type: 'html'
  html: string
  /** The html is a whole table row (<tr>…</tr>), kept exactly as written. */
  raw: boolean
}
export type Block = HeadingBlock | TextBlock | ImageBlock | ButtonBlock | DividerBlock | SpacerBlock | ColumnsBlock | SocialBlock | FooterBlock | HtmlBlock

export interface Design {
  /** Email width, px. */
  width: number
  /** Around the email. */
  background: string
  /** Behind the content. */
  content_bg: string
  font: string
  text_color: string
  link_color: string
  blocks: Block[]
}

export const FONTS = [
  'Arial, Helvetica, sans-serif',
  'Helvetica, Arial, sans-serif',
  'Verdana, Geneva, sans-serif',
  'Tahoma, Geneva, sans-serif',
  "'Trebuchet MS', Helvetica, sans-serif",
  "Georgia, 'Times New Roman', serif",
  "'Times New Roman', Times, serif",
  "'Courier New', Courier, monospace",
] as const

export const DESIGN_DEFAULTS: Omit<Design, 'blocks'> = {
  width: 600,
  background: '#f4f4f5',
  content_bg: '#ffffff',
  font: FONTS[0],
  text_color: '#111827',
  link_color: '#2563eb',
}

/** Placeholders the sender fills per person ({{key|fallback}}). */
export const TEMPLATE_PLACEHOLDERS = ['contact.first_name|there', 'contact.name', 'contact.company', 'contact.email', 'contact.phone'] as const

export const MAX_BLOCKS = 80

// ------------------------------------------------------------
// Cleaning what the editor (or a request) sends
// ------------------------------------------------------------

const COLOR = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i
export function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && COLOR.test(v.trim()) ? v.trim().toLowerCase() : fallback
}
function optColor(v: unknown): string {
  return typeof v === 'string' && COLOR.test(v.trim()) ? v.trim().toLowerCase() : ''
}
function str(v: unknown, max: number, fallback = ''): string {
  return typeof v === 'string' ? v.slice(0, max) : fallback
}
function num(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback
}
function align(v: unknown, fallback: Align = 'left'): Align {
  return v === 'left' || v === 'center' || v === 'right' ? v : fallback
}
/** Links: https, http, mailto, tel, or a placeholder; anything else is dropped. */
export function safeUrl(v: unknown): string {
  const s = typeof v === 'string' ? v.trim().slice(0, 2000) : ''
  if (!s) return ''
  if (/^(https?:\/\/|mailto:|tel:)/i.test(s) || /^\{\{[\w.|\s-]+\}\}$/.test(s)) return s
  return ''
}
/** Images: https only. */
export function safeImage(v: unknown): string {
  const s = typeof v === 'string' ? v.trim().slice(0, 2000) : ''
  return /^https:\/\//i.test(s) ? s : ''
}

let seq = 0
export function blockId(): string {
  seq = (seq + 1) % 1_000_000
  return `b${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** A new block with its defaults. */
export function newBlock(type: BlockType): Block {
  const base = { id: blockId(), pad_y: 12, pad_x: 24, bg: '' }
  switch (type) {
    case 'heading':
      return { ...base, type, text: 'Your heading', level: 1, align: 'left', color: '' }
    case 'text':
      return { ...base, type, text: 'Hi {{contact.first_name|there}},\n\nWrite your message here.', align: 'left', color: '', size: 15 }
    case 'image':
      return { ...base, type, src: '', alt: '', href: '', width: 100, align: 'center' }
    case 'button':
      return { ...base, type, label: 'Learn more', href: 'https://', color: '#2563eb', text_color: '#ffffff', radius: 6, align: 'center', full: false }
    case 'divider':
      return { ...base, type, color: '#e5e7eb', thickness: 1 }
    case 'spacer':
      return { ...base, type, pad_y: 0, height: 24 }
    case 'columns':
      return { ...base, type, cells: [emptyCell('Column one'), emptyCell('Column two')] }
    case 'social':
      return { ...base, type, links: [{ network: 'facebook', url: 'https://' }, { network: 'instagram', url: 'https://' }], align: 'center' }
    case 'footer':
      return { ...base, type, text: 'Your company · Your address', align: 'center', pad_y: 20 }
    case 'html':
      return { ...base, type, html: '<p>Your HTML</p>', raw: false }
  }
}
function emptyCell(title: string): Cell {
  return { src: '', alt: '', title, text: 'A few words about it.', label: '', href: '' }
}

function cleanBlock(raw: unknown): Block | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (!BLOCK_TYPES.includes(r.type as BlockType)) return null
  const type = r.type as BlockType
  const d = newBlock(type) as unknown as Record<string, unknown>
  const base = {
    id: typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : (d.id as string),
    pad_y: num(r.pad_y, 0, 80, d.pad_y as number),
    pad_x: num(r.pad_x, 0, 80, d.pad_x as number),
    bg: optColor(r.bg),
  }
  switch (type) {
    case 'heading':
      return { ...base, type, text: str(r.text, 500), level: r.level === 2 || r.level === 3 ? r.level : 1, align: align(r.align), color: optColor(r.color) }
    case 'text':
      return { ...base, type, text: str(r.text, 20000), align: align(r.align), color: optColor(r.color), size: num(r.size, 10, 28, 15) }
    case 'image':
      return { ...base, type, src: safeImage(r.src), alt: str(r.alt, 300), href: safeUrl(r.href), width: num(r.width, 10, 100, 100), align: align(r.align, 'center') }
    case 'button':
      return {
        ...base,
        type,
        label: str(r.label, 120),
        href: safeUrl(r.href),
        color: color(r.color, '#2563eb'),
        text_color: color(r.text_color, '#ffffff'),
        radius: num(r.radius, 0, 40, 6),
        align: align(r.align, 'center'),
        full: r.full === true,
      }
    case 'divider':
      return { ...base, type, color: color(r.color, '#e5e7eb'), thickness: num(r.thickness, 1, 8, 1) }
    case 'spacer':
      return { ...base, type, height: num(r.height, 4, 200, 24) }
    case 'columns': {
      const cells = (Array.isArray(r.cells) ? r.cells : []).slice(0, 3).map((c) => {
        const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
        return { src: safeImage(o.src), alt: str(o.alt, 300), title: str(o.title, 200), text: str(o.text, 3000), label: str(o.label, 120), href: safeUrl(o.href) }
      })
      while (cells.length < 2) cells.push(emptyCell(''))
      return { ...base, type, cells }
    }
    case 'social': {
      const links = (Array.isArray(r.links) ? r.links : [])
        .slice(0, 8)
        .map((l) => (l && typeof l === 'object' ? (l as Record<string, unknown>) : {}))
        .filter((l) => SOCIAL_NETWORKS.includes(l.network as SocialNetwork))
        .map((l) => ({ network: l.network as SocialNetwork, url: safeUrl(l.url) }))
      return { ...base, type, links, align: align(r.align, 'center') }
    }
    case 'footer':
      return { ...base, type, text: str(r.text, 3000), align: align(r.align, 'center') }
    case 'html':
      return { ...base, type, html: str(r.html, 200000), raw: r.raw === true }
  }
}

export function normalizeDesign(raw: unknown): Design {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const blocks: Block[] = []
  const ids = new Set<string>()
  for (const b of Array.isArray(r.blocks) ? r.blocks : []) {
    if (blocks.length >= MAX_BLOCKS) break
    const c = cleanBlock(b)
    if (!c) continue
    if (ids.has(c.id)) c.id = blockId()
    ids.add(c.id)
    blocks.push(c)
  }
  return {
    width: num(r.width, 320, 900, DESIGN_DEFAULTS.width),
    background: color(r.background, DESIGN_DEFAULTS.background),
    content_bg: color(r.content_bg, DESIGN_DEFAULTS.content_bg),
    font: FONTS.includes(r.font as (typeof FONTS)[number]) ? (r.font as string) : DESIGN_DEFAULTS.font,
    text_color: color(r.text_color, DESIGN_DEFAULTS.text_color),
    link_color: color(r.link_color, DESIGN_DEFAULTS.link_color),
    blocks,
  }
}

// ------------------------------------------------------------
// Design → email HTML (tables and inline styles)
// ------------------------------------------------------------

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** **bold**, *italic*, [words](link), bare links, line breaks, blank line = paragraph. Everything else is escaped. */
export function inlineText(text: string, linkColor: string): string {
  let s = esc(text)
  s = s.replace(/\[([^\]\n]{1,300})\]\(([^)\s]{1,2000})\)/g, (_, words: string, url: string) => {
    const u = safeUrl(url.replace(/&amp;/g, '&'))
    return u ? `<a href="${esc(u)}" style="color:${linkColor};text-decoration:underline">${words}</a>` : words
  })
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (_, pre: string, url: string) => `${pre}<a href="${url}" style="color:${linkColor};text-decoration:underline">${url}</a>`)
  s = s.replace(/\*\*([^*\n]{1,500})\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]{1,500})\*(?!\*)/g, '$1<em>$2</em>')
  return s
}
function paragraphs(text: string, style: string, linkColor: string): string {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 12px 0;${style}">${inlineText(p, linkColor).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

const HEADING_SIZE = { 1: 28, 2: 22, 3: 18 } as const
const SOCIAL_LABEL: Record<SocialNetwork, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  x: 'X',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  whatsapp: 'WhatsApp',
  website: 'Website',
}

function buttonHtml(label: string, href: string, bg: string, fg: string, radius: number, full: boolean, font: string): string {
  const a = `<a href="${esc(href || '#')}" style="display:${full ? 'block' : 'inline-block'};background:${bg};color:${fg};font-family:${esc(font)};font-size:15px;font-weight:bold;line-height:1.2;text-decoration:none;padding:12px 24px;border-radius:${radius}px;mso-padding-alt:0">${esc(label)}</a>`
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${full ? ' width="100%"' : ''} style="border-collapse:separate${full ? ';width:100%' : ''}"><tr><td align="center" bgcolor="${bg}" style="border-radius:${radius}px">${a}</td></tr></table>`
}

/** The inside of one block's row. */
function blockBody(b: Block, d: Design): string {
  const textColor = (c: string) => c || d.text_color
  switch (b.type) {
    case 'heading': {
      const size = HEADING_SIZE[b.level]
      return `<h${b.level} style="margin:0;font-family:${esc(d.font)};font-size:${size}px;line-height:1.25;font-weight:bold;color:${textColor(b.color)};text-align:${b.align}">${inlineText(b.text, d.link_color).replace(/\n/g, '<br>')}</h${b.level}>`
    }
    case 'text':
      return `<div style="font-family:${esc(d.font)};font-size:${b.size}px;line-height:1.6;color:${textColor(b.color)};text-align:${b.align}">${paragraphs(b.text, '', d.link_color)}</div>`
    case 'image': {
      if (!b.src) return `<div style="font-family:${esc(d.font)};font-size:13px;color:#9ca3af;text-align:center;border:1px dashed #d1d5db;padding:24px">Image</div>`
      const w = Math.round(((d.width - b.pad_x * 2) * b.width) / 100)
      const img = `<img src="${esc(b.src)}" alt="${esc(b.alt)}" width="${w}" style="display:block;width:100%;max-width:${w}px;height:auto;border:0;outline:none;text-decoration:none">`
      const inner = b.href ? `<a href="${esc(b.href)}" style="text-decoration:none">${img}</a>` : img
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${b.align}" style="margin:${b.align === 'center' ? '0 auto' : '0'}"><tr><td style="width:${w}px;max-width:100%">${inner}</td></tr></table>`
    }
    case 'button':
      return `<div style="text-align:${b.align}">${buttonHtml(b.label, b.href, b.color, b.text_color, b.radius, b.full, d.font)}</div>`
    case 'divider':
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td style="border-top:${b.thickness}px solid ${b.color};font-size:0;line-height:0;height:0">&nbsp;</td></tr></table>`
    case 'spacer':
      return `<div style="height:${b.height}px;line-height:${b.height}px;font-size:0">&nbsp;</div>`
    case 'columns': {
      const n = b.cells.length
      const pct = Math.floor(100 / n)
      const cells = b.cells
        .map((c) => {
          const parts: string[] = []
          if (c.src) {
            const img = `<img src="${esc(c.src)}" alt="${esc(c.alt)}" style="display:block;width:100%;height:auto;border:0">`
            parts.push(`<div style="margin:0 0 10px 0">${c.href ? `<a href="${esc(c.href)}">${img}</a>` : img}</div>`)
          }
          if (c.title) parts.push(`<p style="margin:0 0 6px 0;font-family:${esc(d.font)};font-size:17px;font-weight:bold;color:${d.text_color}">${esc(c.title)}</p>`)
          if (c.text) parts.push(`<div style="font-family:${esc(d.font)};font-size:14px;line-height:1.5;color:${d.text_color}">${paragraphs(c.text, '', d.link_color)}</div>`)
          if (c.label) parts.push(buttonHtml(c.label, c.href, d.link_color, '#ffffff', 6, false, d.font))
          return `<td class="crm-col" valign="top" width="${pct}%" style="width:${pct}%;padding:0 8px;vertical-align:top">${parts.join('')}</td>`
        })
        .join('')
      return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="table-layout:fixed"><tr>${cells}</tr></table>`
    }
    case 'social': {
      const links = b.links
        .filter((l) => l.url)
        .map((l) => `<a href="${esc(l.url)}" style="display:inline-block;margin:0 6px 6px 0;padding:6px 12px;border-radius:999px;background:#f3f4f6;color:${d.text_color};font-family:${esc(d.font)};font-size:13px;text-decoration:none">${SOCIAL_LABEL[l.network]}</a>`)
        .join('')
      return `<div style="text-align:${b.align}">${links}</div>`
    }
    case 'footer':
      return `<div style="font-family:${esc(d.font)};font-size:12px;line-height:1.5;color:#6b7280;text-align:${b.align}">${paragraphs(b.text, '', '#6b7280')}</div>`
    case 'html':
      return b.html
  }
}

/** One block as a table row, wrapped in markers so HTML edits can be turned back into blocks. */
export function renderBlock(b: Block, d: Design): string {
  const row =
    b.type === 'html' && b.raw
      ? b.html
      : `<tr><td style="padding:${b.pad_y}px ${b.pad_x}px${b.bg ? `;background:${b.bg}` : ''}"${b.bg ? ` bgcolor="${b.bg}"` : ''}>${blockBody(b, d)}</td></tr>`
  return `<!--crm:block:${b.id}-->\n${row}\n<!--/crm:block-->`
}

export function renderHead(d: Design, title = ''): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(title)}</title>
<style>
body{margin:0;padding:0;}
img{-ms-interpolation-mode:bicubic;}
@media only screen and (max-width:${d.width + 20}px){.crm-wrap{width:100% !important;}.crm-col{display:block !important;width:100% !important;padding:0 0 16px 0 !important;}}
</style>
</head>
<body style="margin:0;padding:0;background:${d.background}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${d.background}" style="background:${d.background}">
<tr><td align="center" style="padding:24px 8px">
<table role="presentation" class="crm-wrap" width="${d.width}" cellpadding="0" cellspacing="0" border="0" bgcolor="${d.content_bg}" style="width:${d.width}px;max-width:100%;background:${d.content_bg}">
<!--crm:blocks-->`
}
export const FOOT = `<!--/crm:blocks-->
</table>
</td></tr>
</table>
</body>
</html>`

/** send: leave out image blocks that have no picture yet (the editor shows a box for them). */
export function renderDesign(d: Design, title = '', opts: { send?: boolean } = {}): string {
  const blocks = opts.send ? d.blocks.filter((b) => !(b.type === 'image' && !b.src)) : d.blocks
  return `${renderHead(d, title)}\n${blocks.map((b) => renderBlock(b, d)).join('\n')}\n${FOOT}`
}

// ------------------------------------------------------------
// HTML → design (after editing in the HTML view)
// ------------------------------------------------------------

export type ParseResult = { ok: true; design: Design; changed: number } | { ok: false }

/**
 * Split edited HTML back into the design's blocks. A block whose HTML is unchanged stays a block; an edited
 * (or new) one becomes an HTML block. If the frame around the blocks was edited, it can't be split: { ok: false }.
 */
export function htmlToDesign(html: string, prev: Design): ParseResult {
  const norm = (s: string) => s.replace(/\r\n/g, '\n').trim()
  const start = html.indexOf('<!--crm:blocks-->')
  const end = html.lastIndexOf('<!--/crm:blocks-->')
  if (start < 0 || end < start) return { ok: false }
  const head = html.slice(0, start + '<!--crm:blocks-->'.length)
  const foot = html.slice(end)
  if (norm(head) !== norm(renderHead(prev, titleOf(html))) || norm(foot) !== norm(FOOT)) return { ok: false }
  const middle = html.slice(start + '<!--crm:blocks-->'.length, end)
  const byId = new Map(prev.blocks.map((b) => [b.id, b]))
  const blocks: Block[] = []
  let changed = 0
  const re = /<!--crm:block:([\w-]{1,40})-->([\s\S]*?)<!--\/crm:block-->/g
  let last = 0
  let m: RegExpExecArray | null
  const loose = (chunk: string) => {
    if (!chunk.trim()) return
    changed++
    blocks.push(asHtmlBlock(chunk))
  }
  while ((m = re.exec(middle))) {
    loose(middle.slice(last, m.index))
    last = m.index + m[0].length
    const old = byId.get(m[1])
    const inner = m[2]
    if (old && norm(renderBlock(old, prev)) === norm(m[0])) blocks.push(old)
    else {
      changed++
      blocks.push({ ...asHtmlBlock(inner), id: old && !blocks.some((b) => b.id === old.id) ? old.id : blockId() })
    }
  }
  loose(middle.slice(last))
  return { ok: true, design: { ...prev, blocks: blocks.slice(0, MAX_BLOCKS) }, changed }
}

function titleOf(html: string): string {
  const t = /<title>([\s\S]*?)<\/title>/i.exec(html)
  return t ? t[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : ''
}

/** A row the user wrote: keep "<tr><td …>inside</td></tr>" as an HTML block with its inside; anything else exactly. */
function asHtmlBlock(chunk: string): HtmlBlock {
  const t = chunk.trim()
  const cell = /^<tr>\s*<td style="padding:(\d{1,2})px (\d{1,2})px(?:;background:(#[0-9a-f]{3,6}))?"(?: bgcolor="#[0-9a-f]{3,6}")?>([\s\S]*)<\/td>\s*<\/tr>$/i.exec(t)
  if (cell && !/<\/td>\s*<td/i.test(cell[4]) && !/<\/tr>/i.test(cell[4]))
    return { id: blockId(), type: 'html', pad_y: Math.min(80, Number(cell[1])), pad_x: Math.min(80, Number(cell[2])), bg: cell[3]?.toLowerCase() ?? '', html: cell[4], raw: false }
  const row = /^<tr[\s>]/i.test(t) ? t : `<tr><td>${t}</td></tr>`
  return { id: blockId(), type: 'html', pad_y: 0, pad_x: 0, bg: '', html: row, raw: true }
}

// ------------------------------------------------------------
// Text version and placeholders in HTML
// ------------------------------------------------------------

/** Readable plain text from email HTML (links as "words (url)"). */
export function emailHtmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, words: string) => {
      const w = words.replace(/<[^>]+>/g, '').trim()
      const u = href.replace(/&amp;/g, '&')
      return !w ? u : w === u || !/^(https?:|mailto:|tel:)/i.test(u) ? w : `${w} (${u})`
    })
    .replace(/<img\b[^>]*alt="([^"]+)"[^>]*>/gi, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h[1-6]|li|blockquote|table)>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** HTML unsubscribe line added to the end of a bulk email (before </body>). */
export function addHtmlFooter(html: string, footer: string): string {
  const i = html.toLowerCase().lastIndexOf('</body>')
  return i < 0 ? html + footer : html.slice(0, i) + footer + html.slice(i)
}
export function unsubscribeHtml(url: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#6b7280;text-align:center;padding:12px 8px 24px">Don't want these emails? <a href="${esc(url)}" style="color:#6b7280;text-decoration:underline">Unsubscribe</a></div>`
}

// ------------------------------------------------------------
// Saving a template
// ------------------------------------------------------------

export interface TemplateInput {
  name: string
  subject: string
  mode: 'design' | 'html'
  design: Design
  /** Only used when mode is 'html'; design mode always renders from the design. */
  html: string
}

export function cleanTemplateInput(raw: unknown): { input: TemplateInput } | { error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 120) : ''
  if (!name) return { error: 'Give the template a name.' }
  const subject = typeof r.subject === 'string' ? r.subject.trim().slice(0, 500) : ''
  const mode = r.mode === 'html' ? 'html' : 'design'
  const design = normalizeDesign(r.design)
  const html = typeof r.html === 'string' ? r.html.slice(0, 500000) : ''
  if (mode === 'html' && !html.trim()) return { error: 'The HTML is empty.' }
  if (mode === 'design' && !design.blocks.length) return { error: 'Add at least one block.' }
  return { input: { name, subject, mode, design, html } }
}

// ------------------------------------------------------------
// Starter templates
// ------------------------------------------------------------

export const STARTERS = ['blank', 'welcome', 'follow_up', 'meeting_reminder', 'newsletter'] as const
export type Starter = (typeof STARTERS)[number]

export function starterDesign(kind: Starter): { subject: string; design: Design } {
  const b = <T extends BlockType>(type: T, patch: Partial<Extract<Block, { type: T }>> = {}) => ({ ...newBlock(type), ...patch }) as Block
  const base = { ...DESIGN_DEFAULTS }
  switch (kind) {
    case 'blank':
      return { subject: '', design: { ...base, blocks: [b('text', { text: 'Hi {{contact.first_name|there}},\n\n' })] } }
    case 'welcome':
      return {
        subject: 'Welcome, {{contact.first_name|there}}!',
        design: {
          ...base,
          blocks: [
            b('heading', { text: 'Welcome aboard!', align: 'center', pad_y: 28 }),
            b('text', { text: 'Hi {{contact.first_name|there}},\n\nThanks for joining us. Here is how to get started in a few minutes.', align: 'center' }),
            b('button', { label: 'Get started', href: 'https://' }),
            b('divider', { pad_y: 20 }),
            b('footer', { text: 'Questions? Just reply to this email.' }),
          ],
        },
      }
    case 'follow_up':
      return {
        subject: 'Following up, {{contact.first_name|there}}',
        design: {
          ...base,
          blocks: [
            b('text', { text: 'Hi {{contact.first_name|there}},\n\nI wanted to follow up on our conversation. Do you have a few minutes this week to talk about next steps?\n\nBest regards,' }),
            b('button', { label: 'Book a time', href: 'https://', align: 'left' }),
          ],
        },
      }
    case 'meeting_reminder':
      return {
        subject: 'Reminder: our meeting',
        design: {
          ...base,
          blocks: [
            b('heading', { text: 'See you soon', level: 2 }),
            b('text', { text: 'Hi {{contact.first_name|there}},\n\nThis is a reminder of our meeting. The link to join is below.' }),
            b('button', { label: 'Join the meeting', href: 'https://', align: 'left' }),
            b('footer', { text: "Can't make it? Reply to this email and we'll find another time.", align: 'left' }),
          ],
        },
      }
    case 'newsletter':
      return {
        subject: 'News from us',
        design: {
          ...base,
          blocks: [
            b('heading', { text: 'This month', align: 'center', pad_y: 28 }),
            b('image', { src: '', alt: 'Banner' }),
            b('text', { text: 'Hi {{contact.first_name|there}},\n\nHere is what is new this month.' }),
            b('columns', {}),
            b('button', { label: 'Read more', href: 'https://' }),
            b('social', {}),
            b('footer', { text: 'Your company · Your address' }),
          ],
        },
      }
  }
}
