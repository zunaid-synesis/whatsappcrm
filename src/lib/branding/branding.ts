// ============================================================
// Workspace branding (Settings → Branding): types, validation and the
// CSS it turns into. Pure, so it runs on the server (root layout), in
// the API route and in the settings preview alike.
// ============================================================

import { BRAND_LOGO_URL, BRAND_NAME } from '@/lib/brand'

export const BRAND_FONTS = [
  { id: 'inter', label: 'Inter', cssVar: '--font-inter' },
  { id: 'roboto', label: 'Roboto', cssVar: '--font-roboto' },
  { id: 'open-sans', label: 'Open Sans', cssVar: '--font-open-sans' },
  { id: 'lato', label: 'Lato', cssVar: '--font-lato' },
  { id: 'poppins', label: 'Poppins', cssVar: '--font-poppins' },
  { id: 'nunito', label: 'Nunito', cssVar: '--font-nunito' },
  { id: 'hind-siliguri', label: 'Hind Siliguri (Bangla)', cssVar: '--font-hind-siliguri' },
] as const

export type BrandFont = (typeof BRAND_FONTS)[number]['id']

/** Root font size per scale. Every rem in the UI follows it. */
export const FONT_SCALES = { sm: '87.5%', md: '100%', lg: '106.25%', xl: '112.5%' } as const
export type FontScale = keyof typeof FONT_SCALES

export const DEFAULT_MODES = ['light', 'dark', 'system'] as const
export type BrandMode = (typeof DEFAULT_MODES)[number]

export const LOGO_MAX_BYTES = 1024 * 1024
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const APP_NAME_MAX = 60

/** What a workspace stored. `null` = not customised, use the default. */
export interface BrandingSettings {
  app_name: string | null
  logo_url: string | null
  brand_color: string | null
  chrome_color: string | null
  default_mode: BrandMode | null
  font: BrandFont | null
  font_scale: FontScale | null
}

export const EMPTY_BRANDING: BrandingSettings = {
  app_name: null,
  logo_url: null,
  brand_color: null,
  chrome_color: null,
  default_mode: null,
  font: null,
  font_scale: null,
}

/** Branding with defaults filled in, as the app renders it. */
export interface ResolvedBranding extends BrandingSettings {
  name: string
  logo: string | null
}

export function resolveBranding(b: Partial<BrandingSettings> | null | undefined): ResolvedBranding {
  const settings = { ...EMPTY_BRANDING, ...(b ?? {}) }
  return {
    ...settings,
    name: settings.app_name?.trim() || BRAND_NAME,
    logo: settings.logo_url || BRAND_LOGO_URL,
  }
}

const HEX = /^#[0-9a-f]{6}$/i

export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && HEX.test(v)
}

export type BrandingValidation =
  | { ok: true; value: Partial<BrandingSettings> }
  | { ok: false; error: string }

/**
 * Validate a settings update. Only known keys pass; `null` or "" resets
 * a field to the default. `logo_url` is not accepted here: logos are set
 * by the upload endpoint, so a caller can't point the logo at any URL.
 */
export function validateBrandingInput(input: unknown): BrandingValidation {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Expected an object' }
  }
  const raw = input as Record<string, unknown>
  const out: Partial<BrandingSettings> = {}
  const empty = (v: unknown) => v === null || v === ''

  if ('app_name' in raw) {
    if (empty(raw.app_name)) out.app_name = null
    else if (typeof raw.app_name !== 'string') return { ok: false, error: 'Name must be text' }
    else {
      const name = raw.app_name.replace(/\s+/g, ' ').trim()
      if (!name) out.app_name = null
      else if (name.length > APP_NAME_MAX) {
        return { ok: false, error: `Name must be ${APP_NAME_MAX} characters or fewer` }
      } else if (/[<>]/.test(name)) return { ok: false, error: 'Name cannot contain < or >' }
      else out.app_name = name
    }
  }
  for (const key of ['brand_color', 'chrome_color'] as const) {
    if (!(key in raw)) continue
    if (empty(raw[key])) out[key] = null
    else if (!isHexColor(raw[key])) return { ok: false, error: 'Colors must look like #1a2b3c' }
    else out[key] = (raw[key] as string).toLowerCase()
  }
  if ('default_mode' in raw) {
    if (empty(raw.default_mode)) out.default_mode = null
    else if (!(DEFAULT_MODES as readonly unknown[]).includes(raw.default_mode)) {
      return { ok: false, error: 'Unknown appearance' }
    } else out.default_mode = raw.default_mode as BrandMode
  }
  if ('font' in raw) {
    if (empty(raw.font)) out.font = null
    else if (!BRAND_FONTS.some((f) => f.id === raw.font)) return { ok: false, error: 'Unknown font' }
    else out.font = raw.font as BrandFont
  }
  if ('font_scale' in raw) {
    if (empty(raw.font_scale)) out.font_scale = null
    else if (!(raw.font_scale as string in FONT_SCALES)) return { ok: false, error: 'Unknown font size' }
    else out.font_scale = raw.font_scale as FontScale
  }
  return { ok: true, value: out }
}

// ---------------------------------------------------------------------
// Color derivation
// ---------------------------------------------------------------------

type Rgb = [number, number, number]

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Black or white text, whichever reads better on `bg`. */
export function readableOn(bg: string): '#ffffff' | '#0b0b0f' {
  return contrast(bg, '#ffffff') >= contrast(bg, '#0b0b0f') ? '#ffffff' : '#0b0b0f'
}

/** Mix `hex` toward white (amount > 0) or black (amount < 0). */
export function shade(hex: string, amount: number): string {
  const target = amount > 0 ? 255 : 0
  const t = Math.min(Math.abs(amount), 1)
  return rgbToHex(hexToRgb(hex).map((c) => c + (target - c) * t) as Rgb)
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex)
  return `rgb(${r} ${g} ${b} / ${alpha})`
}

/**
 * CSS for the workspace's colors, font and size. Scoped by attributes the
 * root layout puts on <html>, and more specific than the stock
 * `html[data-theme=…]` accents, so branding wins over an agent's accent.
 */
export function brandingCss(b: BrandingSettings): string {
  const rules: string[] = []
  if (b.brand_color && isHexColor(b.brand_color)) {
    const c = b.brand_color
    const dark = luminance(c) < 0.5
    rules.push(
      `html[data-brand][data-theme]{` +
        `--primary:${c};--primary-foreground:${readableOn(c)};` +
        `--primary-hover:${shade(c, dark ? 0.12 : -0.1)};` +
        `--primary-soft:${withAlpha(c, 0.12)};--primary-soft-2:${withAlpha(c, 0.22)};` +
        `--ring:${c};--chart-1:${c};--sidebar-primary:${c};` +
        `--sidebar-primary-foreground:${readableOn(c)};}`,
    )
  }
  if (b.chrome_color && isHexColor(b.chrome_color)) {
    const c = b.chrome_color
    const fg = readableOn(c)
    // Surfaces inside the sidebar / top bar re-derive from the chrome
    // color so text, borders and hovers stay readable on it.
    rules.push(
      `html[data-chrome] .brand-chrome{` +
        `--card:${c};--background:${c};--foreground:${fg};--card-foreground:${fg};` +
        `--muted:${withAlpha(fg, 0.1)};--muted-foreground:${withAlpha(fg, 0.72)};` +
        `--border:${withAlpha(fg, 0.14)};--accent:${withAlpha(fg, 0.1)};` +
        `--accent-foreground:${fg};--popover-foreground:inherit;` +
        `background-color:${c};color:${fg};}`,
    )
  }
  const font = BRAND_FONTS.find((f) => f.id === b.font)
  if (font && font.id !== 'inter') {
    rules.push(`html[data-font]{--font-sans:var(${font.cssVar});}`)
  }
  if (b.font_scale && b.font_scale !== 'md' && b.font_scale in FONT_SCALES) {
    rules.push(`html[data-font-scale]{font-size:${FONT_SCALES[b.font_scale]};}`)
  }
  return rules.join('\n')
}

/** Attributes the root layout sets on <html> to switch the CSS on. */
export function brandingHtmlAttributes(b: BrandingSettings): Record<string, string> {
  const attrs: Record<string, string> = {}
  if (b.brand_color) attrs['data-brand'] = ''
  if (b.chrome_color) attrs['data-chrome'] = ''
  if (b.font && b.font !== 'inter') attrs['data-font'] = b.font
  if (b.font_scale && b.font_scale !== 'md') attrs['data-font-scale'] = b.font_scale
  if (b.default_mode) attrs['data-default-mode'] = b.default_mode
  return attrs
}
