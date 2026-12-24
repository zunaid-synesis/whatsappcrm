import { ImageResponse } from 'next/og'
import { getPublicBranding } from '@/lib/branding/server'
import { readableOn } from '@/lib/branding/branding'

// App icons for the installable app (manifest, Apple touch icon), drawn
// from the branding logo. "maskable" keeps the logo inside the safe zone
// Android crops to; the others put it on a white tile.

const SIZES: Record<string, { px: number; maskable: boolean }> = {
  '180': { px: 180, maskable: false },
  '192': { px: 192, maskable: false },
  '512': { px: 512, maskable: false },
  maskable: { px: 512, maskable: true },
}

export const dynamic = 'force-dynamic'

const MAX_LOGO_BYTES = 2 * 1024 * 1024

/**
 * Loads the logo as a data URL for the renderer. Only from this site
 * (the default logo under /public) or our Supabase storage, which is
 * where uploads go: nothing else is fetched. PNG/JPEG only (the renderer
 * can't draw WebP); anything else falls back to the letter mark.
 */
async function loadLogo(src: string | null, base: string): Promise<string | null> {
  if (!src) return null
  let url: URL
  try {
    url = new URL(src, base)
  } catch {
    return null
  }
  const allowed = new Set([new URL(base).host])
  if (process.env.NEXT_PUBLIC_SUPABASE_URL) {
    allowed.add(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host)
  }
  if (!allowed.has(url.host) || !/^https?:$/.test(url.protocol)) return null
  try {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    const type = res.headers.get('content-type')?.split(';')[0].trim() ?? ''
    if (type !== 'image/png' && type !== 'image/jpeg') return null
    const buf = await res.arrayBuffer()
    if (buf.byteLength > MAX_LOGO_BYTES) return null
    return `data:${type};base64,${Buffer.from(buf).toString('base64')}`
  } catch {
    return null
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ size: string }> }) {
  const { size } = await ctx.params
  const spec = SIZES[size]
  if (!spec) return new Response('Not found', { status: 404 })

  const b = await getPublicBranding()
  const brand = b.brand_color ?? '#7c3aed'
  // Satori draws PNG and JPEG logos; anything else gets the letter mark.
  const logo = await loadLogo(b.logo, req.url)
  const inner = Math.round(spec.px * (spec.maskable ? 0.56 : 0.72))
  const letter = (b.name.trim()[0] ?? 'C').toUpperCase()

  const res = new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: logo ? '#ffffff' : brand,
          borderRadius: spec.maskable ? 0 : Math.round(spec.px * 0.22),
        }}
      >
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logo} width={inner} height={inner} style={{ objectFit: 'contain' }} alt="" />
        ) : (
          <span
            style={{
              fontSize: Math.round(inner * 0.75),
              fontWeight: 700,
              color: readableOn(brand),
              lineHeight: 1,
            }}
          >
            {letter}
          </span>
        )}
      </div>
    ),
    { width: spec.px, height: spec.px },
  )
  res.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
  return res
}
