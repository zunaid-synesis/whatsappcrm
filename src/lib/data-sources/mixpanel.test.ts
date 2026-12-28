import { describe, expect, it } from 'vitest'
import { engage, exportEvents, listEventNames, MixpanelError } from './mixpanel'
import { DEFAULT_MIXPANEL, type AppEvent } from './core'

const cfg = { ...DEFAULT_MIXPANEL, region: 'eu' as const, project_id: '42', username: 'sa' }

function fakeFetch(res: Response, seen: { url?: string; init?: RequestInit } = {}): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    seen.url = String(url)
    seen.init = init
    return res
  }) as unknown as typeof fetch
}

describe('mixpanel client', () => {
  it('lists event names with the service account and project', async () => {
    const seen: { url?: string; init?: RequestInit } = {}
    const names = await listEventNames(cfg, 'secret', fakeFetch(new Response(JSON.stringify(['A', 'B', 3])), seen))
    expect(names).toEqual(['A', 'B'])
    expect(seen.url).toBe('https://eu.mixpanel.com/api/query/events/names?project_id=42&type=general&limit=255')
    expect((seen.init?.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('sa:secret').toString('base64')}`)
  })

  it('explains a refused service account', async () => {
    await expect(listEventNames(cfg, 's', fakeFetch(new Response('nope', { status: 401 })))).rejects.toThrow(/refused the service account/)
    await expect(listEventNames(cfg, 's', fakeFetch(new Response('', { status: 429 })))).rejects.toBeInstanceOf(MixpanelError)
  })

  it('looks up profiles by where or by ids', async () => {
    const seen: { url?: string; init?: RequestInit } = {}
    const body = { results: [{ $distinct_id: 'u1', $properties: { $phone: '+8801712345678' } }, { $properties: {} }] }
    const out = await engage(cfg, 's', { where: 'properties["$phone"] == "1"', output_properties: ['$phone'] }, fakeFetch(new Response(JSON.stringify(body)), seen))
    expect(out).toEqual([{ distinct_id: 'u1', properties: { $phone: '+8801712345678' } }])
    const form = new URLSearchParams(String(seen.init?.body))
    expect(form.get('where')).toBe('properties["$phone"] == "1"')
    expect(form.get('output_properties')).toBe('["$phone"]')
    expect(seen.init?.method).toBe('POST')
  })

  it('streams the export, including lines split across chunks', async () => {
    const lines = [
      JSON.stringify({ event: 'A', properties: { time: 1766923200, distinct_id: 'u1', $insert_id: 'i1' } }),
      JSON.stringify({ event: 'B', properties: { time: 1766923201, distinct_id: 'u2', $insert_id: 'i2' } }),
      'garbage',
      JSON.stringify({ event: 'C', properties: { time: 1766923202, distinct_id: 'u3', $insert_id: 'i3' } }),
    ].join('\n')
    const enc = new TextEncoder().encode(lines)
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < enc.length; i += 17) c.enqueue(enc.slice(i, i + 17))
        c.close()
      },
    })
    const seen: { url?: string } = {}
    const got: AppEvent[] = []
    const res = await exportEvents(cfg, 's', { from: '2026-12-01', to: '2026-12-07', events: ['A', 'B', 'C'] }, (e) => got.push(e), fakeFetch(new Response(stream), seen))
    expect(got.map((e) => e.external_id)).toEqual(['i1', 'i2', 'i3'])
    expect(res).toEqual({ complete: true, lines: 4 })
    expect(seen.url).toContain('https://data-eu.mixpanel.com/api/2.0/export?project_id=42&from_date=2026-12-01&to_date=2026-12-07&event=')
  })
})

describe('sampleProfileProperties', () => {
  it('lists properties, most common first, with a sample value', async () => {
    const { sampleProfileProperties } = await import('./mixpanel')
    const body = { results: [
      { $distinct_id: 'a', $properties: { $email: 'a@x.com', plan: 'pro', tags: ['x'] } },
      { $distinct_id: 'b', $properties: { $email: 'b@x.com', tags: ['y'] } },
    ] }
    const seen: { init?: RequestInit } = {}
    const out = await sampleProfileProperties(cfg, 's', fakeFetch(new Response(JSON.stringify(body)), seen))
    expect(out.sampled).toBe(2)
    expect(out.properties).toEqual([
      { name: '$email', count: 2, sample: 'a@x.com' },
      { name: 'tags', count: 2, sample: null },
      { name: 'plan', count: 1, sample: 'pro' },
    ])
    expect(new URLSearchParams(String(seen.init?.body)).has('output_properties')).toBe(false)
  })
})
