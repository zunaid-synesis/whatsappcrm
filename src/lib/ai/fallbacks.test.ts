import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: (s: string) => `enc(${s})`,
  decrypt: (s: string) => s.replace(/^enc\((.*)\)$/, '$1'),
}))

import { parseFallbackInputs, resolveFallbacks } from './fallbacks'
import { AiError } from './types'

describe('parseFallbackInputs', () => {
  it('rejects non-arrays and bad entries', () => {
    expect(parseFallbackInputs('x')).toBeNull()
    expect(parseFallbackInputs([{ provider: 'nope', model: 'm' }])).toBeNull()
    expect(parseFallbackInputs([{ provider: 'gemini', model: '  ' }])).toBeNull()
  })

  it('normalises fields', () => {
    expect(
      parseFallbackInputs([{ provider: 'gemini', model: ' gemma-3-4b-it ', api_key: ' k ', stored_index: 1 }]),
    ).toEqual([
      { provider: 'gemini', model: 'gemma-3-4b-it', base_url: null, api_key: 'k', stored_index: 1 },
    ])
  })
})

describe('resolveFallbacks', () => {
  const stored = [{ provider: 'gemini' as const, model: 'gemini-2.5-flash', base_url: null, api_key: 'enc(old)' }]

  it('validates and encrypts a new key', async () => {
    const validate = vi.fn().mockResolvedValue(undefined)
    const res = await resolveFallbacks(
      [{ provider: 'openai', model: 'gpt-x', base_url: null, api_key: 'sk-new' }],
      [],
      { validate },
    )
    expect(res).toEqual({
      ok: true,
      fallbacks: [{ provider: 'openai', model: 'gpt-x', base_url: null, api_key: 'enc(sk-new)' }],
    })
    expect(validate).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'sk-new', model: 'gpt-x' }))
  })

  it('keeps an unchanged saved fallback without calling the provider', async () => {
    const validate = vi.fn()
    const res = await resolveFallbacks(
      [{ provider: 'gemini', model: 'gemini-2.5-flash', base_url: null, stored_index: 0 }],
      stored,
      { validate },
    )
    expect(res).toEqual({ ok: true, fallbacks: stored })
    expect(validate).not.toHaveBeenCalled()
  })

  it('re-validates a saved key when the model changes', async () => {
    const validate = vi.fn().mockResolvedValue(undefined)
    await resolveFallbacks(
      [{ provider: 'gemini', model: 'gemma-3-12b-it', base_url: null, stored_index: 0 }],
      stored,
      { validate },
    )
    expect(validate).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'old', model: 'gemma-3-12b-it' }))
  })

  it('requires a key when the provider changed or nothing is stored', async () => {
    const res = await resolveFallbacks(
      [{ provider: 'openai', model: 'gpt-x', base_url: null, stored_index: 0 }],
      stored,
      { validate: vi.fn() },
    )
    expect(res).toEqual({ ok: false, failure: { kind: 'key_required', position: 1 } })
  })

  it('caps the list and reports provider failures with their position', async () => {
    const three = Array.from({ length: 3 }, () => ({ provider: 'gemini' as const, model: 'm', base_url: null, api_key: 'k' }))
    expect(await resolveFallbacks(three, [], { validate: vi.fn() })).toEqual({ ok: false, failure: { kind: 'too_many' } })

    const validate = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new AiError('bad key', { code: 'invalid_key', status: 401 }))
    const res = await resolveFallbacks(three.slice(0, 2), [], { validate })
    expect(res).toEqual({
      ok: false,
      failure: { kind: 'provider_error', position: 2, message: 'bad key', code: 'invalid_key' },
    })
  })
})
