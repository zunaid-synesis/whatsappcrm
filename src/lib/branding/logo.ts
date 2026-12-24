// Logo file helpers for Settings → Branding.

export interface LogoType {
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  ext: 'png' | 'jpg' | 'webp'
}

/** The image type from the file's first bytes, or null if it isn't one we accept. */
export function sniffLogoType(bytes: Uint8Array): LogoType | null {
  const b = bytes
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' }
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' }
  }
  if (
    b.length >= 12 &&
    String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF' &&
    String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' }
  }
  return null
}

/**
 * New random object path per upload: browsers never show a cached old
 * logo, and the public URL doesn't reveal the workspace id.
 */
export function logoObjectPath(type: LogoType, id: string = crypto.randomUUID()): string {
  return `logos/${id}.${type.ext}`
}

/**
 * The object path inside the `branding` bucket for a stored logo URL, or
 * null if the URL isn't one of our uploaded logos. Only ever called with
 * the URL stored on the caller's own workspace row.
 */
export function logoPathFromUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const marker = '/storage/v1/object/public/branding/'
  const i = url.indexOf(marker)
  if (i < 0) return null
  const path = decodeURIComponent(url.slice(i + marker.length).split('?')[0])
  return /^logos\/[A-Za-z0-9-]+\.(png|jpg|webp)$/.test(path) ? path : null
}
