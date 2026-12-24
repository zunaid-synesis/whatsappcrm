import type { MetadataRoute } from 'next'
import { getPublicBranding } from '@/lib/branding/server'

// Web app manifest: makes the CRM installable on Windows/macOS (Chrome,
// Edge), Android and iOS. Browsers fetch it without cookies, so it uses
// the public branding (BRAND_ACCOUNT_ID), not a signed-in workspace.
export const dynamic = 'force-dynamic'

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const b = await getPublicBranding()
  const theme = b.chrome_color ?? b.brand_color ?? '#0f172a'
  return {
    id: '/',
    name: b.name,
    short_name: b.name.length > 14 ? b.name.split(/\s+/)[0].slice(0, 14) : b.name,
    description: `${b.name} — WhatsApp and Messenger inbox`,
    start_url: '/inbox',
    scope: '/',
    display: 'standalone',
    display_override: ['window-controls-overlay', 'standalone'],
    orientation: 'any',
    background_color: '#0b0b0f',
    theme_color: theme,
    categories: ['business', 'productivity'],
    icons: [
      { src: '/app-icon/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/maskable', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Inbox', url: '/inbox', icons: [{ src: '/app-icon/192', sizes: '192x192' }] },
      { name: 'Contacts', url: '/contacts', icons: [{ src: '/app-icon/192', sizes: '192x192' }] },
    ],
  }
}
