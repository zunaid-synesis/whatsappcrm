// ============================================================
// Platform branding — name and logo, set per deployment.
//
//   NEXT_PUBLIC_APP_NAME   e.g. "Acme Inbox"  (default "wacrm")
//   NEXT_PUBLIC_APP_LOGO   path or URL of a square image, e.g.
//                          "/brand/logo.png" (file in public/brand/)
//
// Both are inlined at build time: change them, then redeploy.
// The name is substituted into every UI message that says "wacrm" or
// "CRM Template for WhatsApp", so no catalogue edits are needed.
// ============================================================

const DEFAULT_NAME = 'wacrm'

export const BRAND_NAME: string = process.env.NEXT_PUBLIC_APP_NAME?.trim() || DEFAULT_NAME

export const BRAND_LOGO_URL: string | null = process.env.NEXT_PUBLIC_APP_LOGO?.trim() || null

const PRODUCT_TITLE = /CRM Template for WhatsApp/g
const PRODUCT_WORD = /\bwacrm\b/g

/** Replace the stock product name in one message string. */
export function brandText(text: string, name: string = BRAND_NAME): string {
  if (name === DEFAULT_NAME) return text
  // `$` in a replacement string is special — escape it.
  const safe = name.replace(/\$/g, '$$$$')
  return text.replace(PRODUCT_TITLE, safe).replace(PRODUCT_WORD, safe)
}

/** Deep-copy a message catalogue with the product name replaced in
 *  every string value (keys are left alone). */
const brandedCache = new WeakMap<object, Map<string, unknown>>()

export function brandMessages<T>(messages: T, name: string = BRAND_NAME): T {
  if (name === DEFAULT_NAME) return messages
  // Runs per request (the name can differ per workspace), so remember
  // the result for each catalogue + name pair.
  const byName = messages && typeof messages === 'object' ? brandedCache.get(messages) : undefined
  const hit = byName?.get(name)
  if (hit) return hit as T
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return brandText(v, name)
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, walk(val)]))
    }
    return v
  }
  const branded = walk(messages) as T
  if (messages && typeof messages === 'object') {
    const map = brandedCache.get(messages) ?? new Map<string, unknown>()
    if (map.size > 50) map.clear()
    map.set(name, branded)
    brandedCache.set(messages, map)
  }
  return branded
}
