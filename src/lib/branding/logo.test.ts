import { describe, expect, it } from 'vitest'
import { logoObjectPath, logoPathFromUrl, sniffLogoType } from './logo'

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
const webp = new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))))

describe('sniffLogoType', () => {
  it('reads the type from the bytes', () => {
    expect(sniffLogoType(png)?.mime).toBe('image/png')
    expect(sniffLogoType(jpg)?.mime).toBe('image/jpeg')
    expect(sniffLogoType(webp)?.mime).toBe('image/webp')
  })
  it('refuses svg, html and empty files', () => {
    expect(sniffLogoType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull()
    expect(sniffLogoType(new TextEncoder().encode('<html>'))).toBeNull()
    expect(sniffLogoType(new Uint8Array())).toBeNull()
  })
})

describe('logo paths', () => {
  it('uses a random name that does not include the workspace', () => {
    expect(logoObjectPath({ mime: 'image/png', ext: 'png' }, 'abc-123')).toBe('logos/abc-123.png')
    expect(logoObjectPath({ mime: 'image/png', ext: 'png' })).toMatch(/^logos\/[0-9a-f-]{36}\.png$/)
  })

  it('maps our public URL back to its path, and nothing else', () => {
    const base = 'https://x.supabase.co/storage/v1/object/public/branding/'
    expect(logoPathFromUrl(`${base}logos/abc-1.png`)).toBe('logos/abc-1.png')
    expect(logoPathFromUrl(`${base}logos/../chat/x.png`)).toBeNull()
    expect(logoPathFromUrl(`${base}other/x.png`)).toBeNull()
    expect(logoPathFromUrl('https://evil.example/logos/x.png')).toBeNull()
    expect(logoPathFromUrl(null)).toBeNull()
  })
})
