/**
 * Push subscriptions carry a URL the server later POSTs to. Only accept
 * the browser vendors' push services, so a crafted "subscription" can
 * never make the server call an arbitrary host (SSRF).
 */
const PUSH_HOSTS: (string | RegExp)[] = [
  'fcm.googleapis.com', // Chrome, Edge on Android, Samsung Internet, Opera
  'android.googleapis.com',
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, // Firefox
  /^([a-z0-9-]+\.)*push\.apple\.com$/, // Safari, iPhone / iPad home-screen apps
  /^([a-z0-9-]+\.)*notify\.windows\.com$/, // Edge on Windows
]

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  if (url.port && url.port !== '443') return false
  if (url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  return PUSH_HOSTS.some((h) => (typeof h === 'string' ? h === host : h.test(host)))
}

/** base64url, the encoding PushSubscription keys use. */
export function isPushKey(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+=*$/.test(value)
}

/** A short "Chrome on Windows" style label from a user agent. */
export function deviceLabelFromUserAgent(ua: string | null | undefined): string {
  const s = ua ?? ''
  const browser = /Edg\//.test(s)
    ? 'Edge'
    : /SamsungBrowser/.test(s)
      ? 'Samsung Internet'
      : /OPR\//.test(s)
        ? 'Opera'
        : /Firefox\//.test(s)
          ? 'Firefox'
          : /Chrome\//.test(s)
            ? 'Chrome'
            : /Safari\//.test(s)
              ? 'Safari'
              : 'Browser'
  const os = /iPhone|iPad|iPod/.test(s)
    ? 'iPhone/iPad'
    : /Android/.test(s)
      ? 'Android'
      : /Windows/.test(s)
        ? 'Windows'
        : /Mac OS X|Macintosh/.test(s)
          ? 'Mac'
          : /Linux/.test(s)
            ? 'Linux'
            : 'device'
  return `${browser} on ${os}`
}
