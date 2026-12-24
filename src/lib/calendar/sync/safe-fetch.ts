import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * Fetch a member-supplied link (an iCal address) without letting it
 * reach private networks: every hop's host must resolve only to public
 * addresses, redirects are followed by hand (at most 3), the body is
 * capped and the whole thing times out.
 */

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number)
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

function isPrivateV6(ip: string): boolean {
  const s = ip.toLowerCase()
  if (s === '::' || s === '::1') return true
  if (s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb')) return true
  const mapped = s.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  return mapped ? isPrivateV4(mapped[1]) : false
}

export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) return isPrivateV4(ip)
  if (v === 6) return isPrivateV6(ip)
  return true
}

async function assertPublicHost(host: string): Promise<void> {
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error('That address is not allowed')
    return
  }
  const addrs = await lookup(host, { all: true, verbatim: true })
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error('That address is not allowed')
}

export async function safeFetchText(
  url: string,
  opts: { maxBytes?: number; timeoutMs?: number; accept?: string } = {},
): Promise<string> {
  const maxBytes = opts.maxBytes ?? 3 * 1024 * 1024
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 10_000)
  try {
    let current = url
    for (let hop = 0; hop < 4; hop++) {
      const u = new URL(current)
      if (u.protocol !== 'https:') throw new Error('Only https links are allowed')
      await assertPublicHost(u.hostname)
      const res = await fetch(u, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: opts.accept ?? 'text/calendar, text/plain, */*', 'User-Agent': 'CRM-Calendar-Sync/1.0' },
      })
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) throw new Error(`Redirect without a location (${res.status})`)
        current = new URL(loc, u).toString()
        continue
      }
      if (!res.ok) throw new Error(`The calendar link answered ${res.status}`)
      const len = Number(res.headers.get('content-length') ?? 0)
      if (len > maxBytes) throw new Error('The calendar is too large')
      const reader = res.body?.getReader()
      if (!reader) return await res.text()
      const chunks: Uint8Array[] = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel()
          throw new Error('The calendar is too large')
        }
        chunks.push(value)
      }
      return new TextDecoder().decode(Buffer.concat(chunks))
    }
    throw new Error('Too many redirects')
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw new Error('The calendar link took too long to answer')
    throw err
  } finally {
    clearTimeout(timer)
  }
}
