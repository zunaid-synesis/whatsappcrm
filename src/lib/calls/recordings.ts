// CC7: copy a call's recording from the phone system into private storage.
import type { SupabaseClient } from '@supabase/supabase-js'

export const RECORDING_BUCKET = 'call-recordings'
const MAX_BYTES = 100 * 1024 * 1024
const TIMEOUT_MS = 45_000
const EXT: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/ogg': 'ogg',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/opus': 'opus',
}

/** Only public https hosts: never this server, a private network or a bare IP. */
export function safeRecordingUrl(raw: string): URL | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null
  const h = u.hostname.toLowerCase()
  if (!h.includes('.') || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) return null
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.startsWith('[') || h.includes(':')) return null
  return u
}

const typeOf = (header: string | null, url: URL): string | null => {
  const t = (header ?? '').split(';')[0].trim().toLowerCase()
  if (EXT[t]) return t
  const ext = url.pathname.split('.').pop()?.toLowerCase()
  const byExt = Object.entries(EXT).find(([, e]) => e === ext)?.[0]
  return t === 'application/octet-stream' || !t ? byExt ?? null : null
}

/** Download and store; records the error on the call instead of throwing. */
export async function storeRecording(db: SupabaseClient, accountId: string, callId: string, recordingUrl: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const fail = async (msg: string) => {
    await db.from('calls').update({ recording_error: msg.slice(0, 300) }).eq('id', callId).eq('account_id', accountId)
    return false
  }
  const url = safeRecordingUrl(recordingUrl)
  if (!url) return fail('Recording link must be a public https address.')
  try {
    const res = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) return fail(`The phone system answered ${res.status}.`)
    const type = typeOf(res.headers.get('content-type'), url)
    if (!type) return fail('The link is not an audio file.')
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return fail('Recording is over 100 MB.')
    const body = new Uint8Array(await res.arrayBuffer())
    if (body.byteLength > MAX_BYTES) return fail('Recording is over 100 MB.')
    if (!body.byteLength) return fail('The recording was empty.')
    const path = `account-${accountId}/${callId}.${EXT[type]}`
    const { error } = await db.storage.from(RECORDING_BUCKET).upload(path, body, { contentType: type, upsert: true })
    if (error) return fail(`Could not store the recording: ${error.message}`)
    await db.from('calls').update({ recording_path: path, recording_stored_at: new Date().toISOString(), recording_error: null }).eq('id', callId).eq('account_id', accountId)
    return true
  } catch (err) {
    return fail(`Could not download the recording: ${(err as Error).message}`)
  }
}

/** A link to play the recording: the stored copy (signed, 10 minutes) or the phone system's own link. */
export async function recordingLink(db: SupabaseClient, call: { recording_path: string | null; recording_url: string | null }): Promise<string | null> {
  if (call.recording_path) {
    const { data } = await db.storage.from(RECORDING_BUCKET).createSignedUrl(call.recording_path, 600)
    if (data?.signedUrl) return data.signedUrl
  }
  return call.recording_url
}
