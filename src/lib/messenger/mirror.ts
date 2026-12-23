import { createHash } from 'node:crypto'
import { mirrorInboundMedia, type MirrorStorage } from '@/lib/whatsapp/mirror-inbound-media'
import { MEDIA_MAX_BYTES } from '@/lib/storage/upload-media'

// Messenger attachment URLs point at Facebook's CDN and expire after a
// while, so inbound media is copied into our own `chat-media` bucket, the
// same way WhatsApp media is (mirror-inbound-media.ts). Best effort: on
// any failure the caller keeps the CDN link.

/** Hosts Messenger serves attachments from. Anything else is refused. */
const ALLOWED_HOST = /(^|\.)(fbcdn\.net|fbsbx\.com|facebook\.com)$/i
const MAX_REDIRECTS = 3
const TIMEOUT_MS = 20_000

export function isMessengerMediaUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && ALLOWED_HOST.test(url.hostname)
  } catch {
    return false
  }
}

/**
 * Digits-only, deterministic object id for a Messenger message id. Digits
 * because the download-name logic hides a leading run of 10+ digits, so
 * agents save "image-….jpg" rather than a long hash; deterministic so a
 * redelivered webhook rewrites the same object.
 */
export function messengerMediaObjectId(messageId: string): string {
  const hex = createHash('sha256').update(messageId).digest('hex').slice(0, 15)
  return BigInt(`0x${hex}`).toString().padStart(19, '0').slice(-19)
}

/** Download from Facebook's CDN (no auth header; host-checked on every hop). */
export async function downloadMessengerMedia(args: {
  downloadUrl: string
}): Promise<{ buffer: Buffer; contentType: string }> {
  let url = args.downloadUrl
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  for (let hop = 0; ; hop++) {
    if (!isMessengerMediaUrl(url)) throw new Error('Not a Messenger media URL')
    const res = await fetch(url, { redirect: 'manual', signal })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel()
      if (!location || hop >= MAX_REDIRECTS) throw new Error('Media redirect could not be followed')
      url = new URL(location, url).toString()
      continue
    }
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`Media download failed: ${res.status}`)
    }
    const declared = Number(res.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > MEDIA_MAX_BYTES) {
      await res.body?.cancel()
      throw new Error(`Media is ${declared} bytes, over the limit`)
    }
    const buffer = Buffer.from(await res.arrayBuffer())
    return { buffer, contentType: res.headers.get('content-type') ?? 'application/octet-stream' }
  }
}

/**
 * Copy one Messenger attachment into storage. Returns the durable media
 * URL, or null (keep the CDN link) when skipped or failed.
 */
export async function mirrorMessengerMedia(args: {
  storage: MirrorStorage
  accountId: string
  messageId: string
  url: string
  sentAt: string
  download?: typeof downloadMessengerMedia
}): Promise<string | null> {
  if (!isMessengerMediaUrl(args.url)) return null
  const download = args.download ?? downloadMessengerMedia
  return mirrorInboundMedia({
    storage: args.storage,
    accountId: args.accountId,
    mediaId: messengerMediaObjectId(args.messageId),
    downloadUrl: args.url,
    accessToken: '',
    // Seconds, like WhatsApp's timestamp: keeps saved names distinct.
    messageTimestamp: Math.floor(Date.parse(args.sentAt) / 1000),
    download: ({ downloadUrl }) => download({ downloadUrl }),
  })
}
