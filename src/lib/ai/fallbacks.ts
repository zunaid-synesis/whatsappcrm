import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import { normalizeOpenAiCompatibleBaseUrl } from './providers/openai-compatible'
import { canReuseStoredAiKey } from './stored-key'
import type { StoredAiFallback } from './config'
import { validateAiCredentials } from './validate'
import { AiError, MAX_AI_FALLBACKS, isAiProvider, type AiProvider } from './types'

// ============================================================
// Backup AI setups: turn the settings form's `fallbacks` array into the
// encrypted jsonb stored on `ai_configs`, validating each changed one
// against its provider first ("verify before save", like the main key).
// ============================================================

/** What the settings form sends for one fallback. `api_key` is only
 *  present when the admin typed a new key; otherwise `stored_index`
 *  points at the saved fallback whose key should be kept. */
export interface FallbackInput {
  provider: AiProvider
  model: string
  base_url: string | null
  api_key?: string
  stored_index?: number
}

export type FallbackFailure =
  | { kind: 'invalid' }
  | { kind: 'too_many' }
  | { kind: 'key_required'; position: number }
  | { kind: 'base_url'; position: number; message: string }
  | { kind: 'provider_error'; position: number; message: string; code: string }

export type ResolveFallbacksResult =
  | { ok: true; fallbacks: StoredAiFallback[] }
  | { ok: false; failure: FallbackFailure }

/** Shape-check the untrusted request value. */
export function parseFallbackInputs(raw: unknown): FallbackInput[] | null {
  if (!Array.isArray(raw)) return null
  const out: FallbackInput[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null
    const e = item as Record<string, unknown>
    if (!isAiProvider(e.provider)) return null
    const model = typeof e.model === 'string' ? e.model.trim() : ''
    if (!model) return null
    out.push({
      provider: e.provider,
      model,
      base_url: typeof e.base_url === 'string' && e.base_url.trim() ? e.base_url.trim() : null,
      api_key: typeof e.api_key === 'string' && e.api_key.trim() ? e.api_key.trim() : undefined,
      stored_index:
        typeof e.stored_index === 'number' && Number.isInteger(e.stored_index)
          ? e.stored_index
          : undefined,
    })
  }
  return out
}

/**
 * Resolve the submitted fallbacks against the stored ones. A fallback is
 * validated with its provider when its key is new or its provider /
 * model / base URL changed; an unchanged one is kept as-is (no call).
 */
export async function resolveFallbacks(
  inputs: FallbackInput[],
  stored: StoredAiFallback[],
  deps: { validate?: typeof validateAiCredentials } = {},
): Promise<ResolveFallbacksResult> {
  const validate = deps.validate ?? validateAiCredentials
  if (inputs.length > MAX_AI_FALLBACKS) return { ok: false, failure: { kind: 'too_many' } }

  const out: StoredAiFallback[] = []
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i]
    const position = i + 1

    let baseUrl: string | null = null
    if (input.provider === 'openai_compatible') {
      try {
        normalizeOpenAiCompatibleBaseUrl(input.base_url ?? '')
      } catch (err) {
        return {
          ok: false,
          failure: {
            kind: 'base_url',
            position,
            message: err instanceof AiError ? err.message : 'Invalid base URL',
          },
        }
      }
      baseUrl = input.base_url
    }

    const previous =
      input.stored_index !== undefined ? stored[input.stored_index] : undefined

    let encryptedKey: string
    let plainKey: string
    let needsCheck: boolean
    if (input.api_key) {
      plainKey = input.api_key
      encryptedKey = encrypt(plainKey)
      needsCheck = true
    } else if (previous && canReuseStoredAiKey(previous, input.provider, baseUrl)) {
      try {
        plainKey = decrypt(previous.api_key)
      } catch {
        return { ok: false, failure: { kind: 'key_required', position } }
      }
      encryptedKey = previous.api_key
      needsCheck = previous.model !== input.model || previous.provider !== input.provider
    } else {
      return { ok: false, failure: { kind: 'key_required', position } }
    }

    if (needsCheck) {
      try {
        await validate({
          provider: input.provider,
          model: input.model,
          apiKey: plainKey,
          baseUrl,
          systemPrompt: null,
          isActive: true,
          autoReplyEnabled: false,
          autoReplyMaxPerConversation: 3,
          handoffAgentId: null,
          embeddingsApiKey: null,
        })
      } catch (err) {
        if (err instanceof AiError) {
          return {
            ok: false,
            failure: { kind: 'provider_error', position, message: err.message, code: err.code },
          }
        }
        throw err
      }
    }

    out.push({ provider: input.provider, model: input.model, base_url: baseUrl, api_key: encryptedKey })
  }
  return { ok: true, fallbacks: out }
}
