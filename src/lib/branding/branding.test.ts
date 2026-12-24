import { describe, expect, it } from 'vitest'
import {
  brandingCss,
  brandingHtmlAttributes,
  EMPTY_BRANDING,
  readableOn,
  resolveBranding,
  shade,
  validateBrandingInput,
} from './branding'

describe('validateBrandingInput', () => {
  it('accepts known fields and normalises them', () => {
    const r = validateBrandingInput({
      app_name: '  Convay   Desk ',
      brand_color: '#7C3AED',
      chrome_color: '',
      default_mode: 'system',
      font: 'poppins',
      font_scale: 'lg',
    })
    expect(r).toEqual({
      ok: true,
      value: {
        app_name: 'Convay Desk',
        brand_color: '#7c3aed',
        chrome_color: null,
        default_mode: 'system',
        font: 'poppins',
        font_scale: 'lg',
      },
    })
  })

  it('ignores unknown keys, including logo_url', () => {
    const r = validateBrandingInput({ logo_url: 'https://evil.example/x.png', account_id: 'other' })
    expect(r).toEqual({ ok: true, value: {} })
  })

  it.each([
    [{ brand_color: 'red' }, /#1a2b3c/],
    [{ brand_color: '#fff' }, /#1a2b3c/],
    [{ chrome_color: 'url(javascript:x)' }, /#1a2b3c/],
    [{ font: 'comic-sans' }, /font/],
    [{ font_scale: 'huge' }, /size/],
    [{ default_mode: 'neon' }, /appearance/],
    [{ app_name: 'x'.repeat(61) }, /60/],
    [{ app_name: '<script>' }, /< or >/],
    [{ app_name: 42 }, /text/],
  ])('refuses %j', (input, message) => {
    const r = validateBrandingInput(input)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(message)
  })

  it('refuses non-objects', () => {
    expect(validateBrandingInput(null).ok).toBe(false)
    expect(validateBrandingInput([]).ok).toBe(false)
  })
})

describe('colors', () => {
  it('picks readable text', () => {
    expect(readableOn('#ffffff')).toBe('#0b0b0f')
    expect(readableOn('#111827')).toBe('#ffffff')
    expect(readableOn('#facc15')).toBe('#0b0b0f')
  })
  it('shades toward white or black', () => {
    expect(shade('#000000', 0.5)).toBe('#808080')
    expect(shade('#ffffff', -1)).toBe('#000000')
  })
})

describe('brandingCss', () => {
  it('is empty for the default look', () => {
    expect(brandingCss(EMPTY_BRANDING)).toBe('')
    expect(brandingHtmlAttributes(EMPTY_BRANDING)).toEqual({})
  })

  it('emits scoped rules only for validated values', () => {
    const css = brandingCss({
      ...EMPTY_BRANDING,
      brand_color: '#2563eb',
      chrome_color: '#0f172a',
      font: 'roboto',
      font_scale: 'xl',
    })
    expect(css).toContain('html[data-brand][data-theme]{--primary:#2563eb;--primary-foreground:#ffffff;')
    expect(css).toContain('html[data-chrome] .brand-chrome{--card:#0f172a;')
    expect(css).toContain('html[data-font]{--font-sans:var(--font-roboto);}')
    expect(css).toContain('html[data-font-scale]{font-size:112.5%;}')
  })

  it('drops anything that is not a hex color or known option', () => {
    const css = brandingCss({
      ...EMPTY_BRANDING,
      brand_color: '#fff;}body{display:none',
      font: 'evil' as never,
      font_scale: 'zz' as never,
    })
    expect(css).toBe('')
  })

  it('sets the matching html attributes', () => {
    expect(
      brandingHtmlAttributes({ ...EMPTY_BRANDING, brand_color: '#000000', default_mode: 'light', font: 'inter' }),
    ).toEqual({ 'data-brand': '', 'data-default-mode': 'light' })
  })
})

describe('resolveBranding', () => {
  it('falls back to the deployment name when not customised', () => {
    expect(resolveBranding(null).name.length).toBeGreaterThan(0)
    expect(resolveBranding({ app_name: 'Acme Inbox' }).name).toBe('Acme Inbox')
  })
})
