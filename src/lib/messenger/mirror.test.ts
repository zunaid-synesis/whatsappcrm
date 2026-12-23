import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  downloadMessengerMedia,
  isMessengerMediaUrl,
  messengerMediaObjectId,
  mirrorMessengerMedia,
} from './mirror'
import type { MirrorStorage } from '@/lib/whatsapp/mirror-inbound-media'

afterEach(() => vi.unstubAllGlobals())

describe('isMessengerMediaUrl', () => {
  it('accepts Facebook CDN hosts over https', () => {
    expect(isMessengerMediaUrl('https://scontent.xx.fbcdn.net/v/t1/x.jpg')).toBe(true)
    expect(isMessengerMediaUrl('https://cdn.fbsbx.com/v/file.pdf')).toBe(true)
  })
  it('refuses other hosts and plain http', () => {
    expect(isMessengerMediaUrl('https://evil.example/fbcdn.net/x.jpg')).toBe(false)
    expect(isMessengerMediaUrl('https://fbcdn.net.evil.example/x.jpg')).toBe(false)
    expect(isMessengerMediaUrl('http://scontent.xx.fbcdn.net/x.jpg')).toBe(false)
    expect(isMessengerMediaUrl('not a url')).toBe(false)
  })
})

describe('messengerMediaObjectId', () => {
  it('is 19 digits and stable per message id', () => {
    const a = messengerMediaObjectId('m_abc:1')
    expect(a).toMatch(/^\d{19}$/)
    expect(messengerMediaObjectId('m_abc:1')).toBe(a)
    expect(messengerMediaObjectId('m_abc:2')).not.toBe(a)
  })
})

describe('downloadMessengerMedia', () => {
  it('refuses a redirect off Facebook', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 302,
        ok: false,
        headers: new Headers({ location: 'https://evil.example/x' }),
        body: null,
      }),
    )
    await expect(
      downloadMessengerMedia({ downloadUrl: 'https://scontent.xx.fbcdn.net/x.jpg' }),
    ).rejects.toThrow(/Not a Messenger media URL/)
  })
})

describe('mirrorMessengerMedia', () => {
  const storageWith = (upload: ReturnType<typeof vi.fn>) =>
    ({ from: () => ({ upload }) }) as unknown as MirrorStorage

  it('uploads into the account inbound folder and returns our media URL', async () => {
    const upload = vi.fn().mockResolvedValue({ error: null })
    const url = await mirrorMessengerMedia({
      storage: storageWith(upload),
      accountId: 'acc1',
      messageId: 'm1',
      url: 'https://scontent.xx.fbcdn.net/x.jpg',
      sentAt: '2026-12-23T10:00:00.000Z',
      download: async () => ({ buffer: Buffer.from('img'), contentType: 'image/jpeg' }),
    })
    expect(upload).toHaveBeenCalledTimes(1)
    const [path, , opts] = upload.mock.calls[0]
    expect(path).toMatch(/^account-acc1\/inbound\/\d{19}-image-\d+\.jpg$/)
    expect(opts).toMatchObject({ contentType: 'image/jpeg', upsert: true })
    expect(url).toContain('chat-media/account-acc1/inbound/')
  })

  it('keeps the CDN link (null) when the URL is not Facebook', async () => {
    const upload = vi.fn()
    expect(
      await mirrorMessengerMedia({
        storage: storageWith(upload),
        accountId: 'acc1',
        messageId: 'm1',
        url: 'https://example.com/x.jpg',
        sentAt: '2026-12-23T10:00:00.000Z',
      }),
    ).toBeNull()
    expect(upload).not.toHaveBeenCalled()
  })

  it('returns null when the download fails', async () => {
    const upload = vi.fn()
    expect(
      await mirrorMessengerMedia({
        storage: storageWith(upload),
        accountId: 'acc1',
        messageId: 'm1',
        url: 'https://scontent.xx.fbcdn.net/x.jpg',
        sentAt: '2026-12-23T10:00:00.000Z',
        download: async () => {
          throw new Error('gone')
        },
      }),
    ).toBeNull()
    expect(upload).not.toHaveBeenCalled()
  })
})
