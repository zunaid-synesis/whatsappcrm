import { describe, expect, it, vi } from 'vitest'
import { safeRecordingUrl, storeRecording } from './recordings'

describe('safeRecordingUrl', () => {
  it('allows public https hosts only', () => {
    expect(safeRecordingUrl('https://pbx.example.com/r/1.mp3')).not.toBeNull()
    for (const bad of ['http://pbx.example.com/r.mp3', 'https://localhost/r.mp3', 'https://10.0.0.5/r.mp3', 'https://[::1]/r.mp3', 'https://user:pw@pbx.example.com/r.mp3', 'https://intranet/r.mp3', 'https://pbx.internal/r.mp3', 'ftp://x.com/a', 'nonsense']) {
      expect(safeRecordingUrl(bad)).toBeNull()
    }
  })
})

function fakeDb() {
  const updates: Record<string, unknown>[] = []
  const uploads: { path: string; type: string }[] = []
  const db = {
    from: () => ({ update: (v: Record<string, unknown>) => (updates.push(v), { eq: () => ({ eq: async () => ({}) }) }) }),
    storage: { from: () => ({ upload: async (path: string, _b: unknown, o: { contentType: string }) => (uploads.push({ path, type: o.contentType }), { error: null }) }) },
  }
  return { db: db as never, updates, uploads }
}
const ACC = '00000000-0000-0000-0000-0000000000aa'
const CALL = '00000000-0000-0000-0000-0000000000bb'

describe('storeRecording', () => {
  it('stores an audio file under the account and call', async () => {
    const { db, updates, uploads } = fakeDb()
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }))
    expect(await storeRecording(db, ACC, CALL, 'https://pbx.example.com/r/1', fetcher as never)).toBe(true)
    expect(uploads).toEqual([{ path: `account-${ACC}/${CALL}.mp3`, type: 'audio/mpeg' }])
    expect(updates[0]).toMatchObject({ recording_path: `account-${ACC}/${CALL}.mp3`, recording_error: null })
  })
  it('refuses non-audio and unsafe links, noting why on the call', async () => {
    const { db, updates, uploads } = fakeDb()
    const html = vi.fn(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }))
    expect(await storeRecording(db, ACC, CALL, 'https://pbx.example.com/r/1', html as never)).toBe(false)
    expect(await storeRecording(db, ACC, CALL, 'https://127.0.0.1/r.mp3', html as never)).toBe(false)
    expect(html).toHaveBeenCalledTimes(1)
    expect(uploads).toHaveLength(0)
    expect(updates.every((u) => typeof u.recording_error === 'string')).toBe(true)
  })
})
