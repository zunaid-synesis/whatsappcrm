import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { embedTexts, toVectorLiteral } from './embeddings'
import { AiError } from './types'

function okEmbeddings(count: number, shuffle = false): Response {
  const rows = Array.from({ length: count }, (_, i) => ({
    embedding: [i, i + 0.5],
    index: i,
  }))
  if (shuffle) rows.reverse()
  return { ok: true, status: 200, json: async () => ({ data: rows }) } as unknown as Response
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
afterEach(() => vi.unstubAllGlobals())

describe('toVectorLiteral', () => {
  it('formats a pgvector literal', () => {
    expect(toVectorLiteral([0.1, 0.2, 0.3])).toBe('[0.1,0.2,0.3]')
  })
})

describe('embedTexts', () => {
  it('returns [] and makes no request for empty input', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await embedTexts('sk-x', [])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('embeds a single batch and sends the key', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) => {
      const n = JSON.parse(opts.body).input.length
      return okEmbeddings(n)
    })
    vi.stubGlobal('fetch', fetchMock)

    const out = await embedTexts('sk-x', ['a', 'b', 'c'])
    expect(out).toHaveLength(3)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toContain('api.openai.com')
    expect(
      (opts as unknown as { headers: Record<string, string> }).headers.Authorization,
    ).toBe('Bearer sk-x')
  })

  it('splits large inputs into multiple batches', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) => {
      const n = JSON.parse(opts.body).input.length
      return okEmbeddings(n)
    })
    vi.stubGlobal('fetch', fetchMock)

    const inputs = Array.from({ length: 100 }, (_, i) => `t${i}`)
    const out = await embedTexts('sk-x', inputs)
    expect(out).toHaveLength(100)
    expect(fetchMock).toHaveBeenCalledTimes(2) // 96 + 4
  })

  it('reorders by index when the provider returns them shuffled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, opts: { body: string }) => {
        const n = JSON.parse(opts.body).input.length
        return okEmbeddings(n, true)
      }),
    )
    const out = await embedTexts('sk-x', ['a', 'b', 'c'])
    expect(out[0]).toEqual([0, 0.5]) // index 0 first despite shuffle
    expect(out[2]).toEqual([2, 2.5])
  })

  it('maps a 401 to an invalid_key AiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: { message: 'bad key' } }),
      } as unknown as Response),
    )
    await expect(embedTexts('sk-x', ['a'])).rejects.toMatchObject({
      code: 'invalid_key',
    })
  })

  it('throws when the provider omits result indices', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ embedding: [0.1] }, { embedding: [0.2] }] }),
      } as unknown as Response),
    )
    await expect(embedTexts('sk-x', ['a', 'b'])).rejects.toBeInstanceOf(AiError)
  })

  it('throws on a malformed response (count mismatch)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ data: [] }),
      } as unknown as Response),
    )
    await expect(embedTexts('sk-x', ['a', 'b'])).rejects.toBeInstanceOf(AiError)
  })
})

describe('embedTexts — Gemini', () => {
  function okGemini(count: number, value = 2): Response {
    const embeddings = Array.from({ length: count }, () => ({
      values: Array.from({ length: 1536 }, () => value),
    }))
    return { ok: true, status: 200, json: async () => ({ embeddings }) } as unknown as Response
  }

  it('calls batchEmbedContents at 1536 dims and returns unit-length vectors', async () => {
    const fetchMock = vi.fn(async () => okGemini(2))
    vi.stubGlobal('fetch', fetchMock)

    const out = await embedTexts('AIza-x', ['a', 'b'], { provider: 'gemini', purpose: 'query' })
    expect(out).toHaveLength(2)
    expect(out[0]).toHaveLength(1536)
    const norm = Math.sqrt(out[0].reduce((s, v) => s + v * v, 0))
    expect(norm).toBeCloseTo(1, 6)

    const [url, opts] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }]
    expect(url).toContain('gemini-embedding-001:batchEmbedContents')
    expect(opts.headers['x-goog-api-key']).toBe('AIza-x')
    const body = JSON.parse(opts.body as string)
    expect(body.requests).toHaveLength(2)
    expect(body.requests[0]).toMatchObject({
      model: 'models/gemini-embedding-001',
      content: { parts: [{ text: 'a' }] },
      taskType: 'RETRIEVAL_QUERY',
      outputDimensionality: 1536,
    })
  })

  it('defaults to RETRIEVAL_DOCUMENT and batches large inputs', async () => {
    const fetchMock = vi.fn(async (_url: string, opts: { body: string }) =>
      okGemini(JSON.parse(opts.body).requests.length),
    )
    vi.stubGlobal('fetch', fetchMock)
    const inputs = Array.from({ length: 150 }, (_, i) => `chunk ${i}`)
    const out = await embedTexts('AIza-x', inputs, { provider: 'gemini' })
    expect(out).toHaveLength(150)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).requests[0].taskType).toBe('RETRIEVAL_DOCUMENT')
  })

  it('rejects a response with the wrong vector size', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ embeddings: [{ values: [1, 2] }] }) }) as unknown as Response),
    )
    await expect(embedTexts('AIza-x', ['a'], { provider: 'gemini' })).rejects.toBeInstanceOf(AiError)
  })

  it('maps an invalid Gemini key to invalid_key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: { message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } }),
      }) as unknown as Response),
    )
    await expect(embedTexts('bad', ['a'], { provider: 'gemini' })).rejects.toMatchObject({
      code: 'invalid_key',
    })
  })
})
