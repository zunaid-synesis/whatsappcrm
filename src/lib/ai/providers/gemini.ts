import { AiError, type ChatMessage, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

interface GeminiContent {
  role: 'user' | 'model'
  parts: { text: string }[]
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] }
    finishReason?: string
  }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
    totalTokenCount?: number
  }
}

/**
 * Gemini's `contents` uses `user` / `model` roles. Like Anthropic it
 * expects the transcript to start on a user turn, so merge consecutive
 * turns and drop any leading assistant greeting.
 */
export function toGeminiContents(messages: ChatMessage[]): GeminiContent[] {
  const merged = mergeConsecutive(messages)
  while (merged.length > 0 && merged[0].role === 'assistant') {
    merged.shift()
  }
  if (merged.length === 0) {
    merged.push({
      role: 'user',
      content: '(The customer has not sent a message yet.)',
    })
  }
  return merged.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }))
}

/**
 * Gemini 2.5 Flash models "think" by default, and thinking tokens count
 * against `maxOutputTokens`. Short WhatsApp replies don't need it, so
 * turn it off where the model allows (Flash / Flash-Lite). Other models
 * (Pro, newer families) keep their own default.
 */
function thinkingConfigFor(model: string): Record<string, unknown> | undefined {
  return /^gemini-2\.5-flash/i.test(model) ? { thinkingBudget: 0 } : undefined
}

/**
 * Gemma models served through the Gemini API reject `systemInstruction`
 * ("Developer instruction is not enabled"). For them the system prompt
 * is folded into the first user turn instead.
 */
export function isGemmaModel(model: string): boolean {
  return /^(models\/)?gemma-/i.test(model.trim())
}

function withInlineSystemPrompt(
  contents: GeminiContent[],
  systemPrompt: string,
): GeminiContent[] {
  const [first, ...rest] = contents
  const preamble = `Instructions (follow these for the whole conversation):\n${systemPrompt}\n\n---\n\nConversation:\n`
  return [{ role: 'user', parts: [{ text: preamble + first.parts[0].text }] }, ...rest]
}

/** Strip a leading `models/` so both `gemini-2.5-flash` and the
 *  `models/gemini-2.5-flash` form Google's docs show are accepted. */
function modelPath(model: string): string {
  return encodeURIComponent(model.trim().replace(/^models\//, ''))
}

/**
 * Call Google's Gemini `generateContent` endpoint with the caller's own
 * key (Google AI Studio). Returns the raw text + token usage (handoff
 * parsing happens in `generateReply`).
 */
export async function generateGemini(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs } = args

  const thinkingConfig = thinkingConfigFor(model)
  const gemma = isGemmaModel(model)
  const contents = toGeminiContents(messages)
  let res: Response
  try {
    res = await fetch(`${GEMINI_BASE_URL}/${modelPath(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(gemma ? {} : { systemInstruction: { parts: [{ text: systemPrompt }] } }),
        contents: gemma ? withInlineSystemPrompt(contents, systemPrompt) : contents,
        generationConfig: {
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          ...(thinkingConfig ? { thinkingConfig } : {}),
        },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await geminiHttpError('Gemini', res)
  }

  const data = (await res.json().catch(() => null)) as GeminiResponse | null

  const blockReason = data?.promptFeedback?.blockReason
  if (blockReason) {
    throw new AiError(`Gemini blocked the request (${blockReason}).`, {
      code: 'blocked',
    })
  }

  const candidate = data?.candidates?.[0]
  const text = candidate?.content?.parts
    ?.filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim()
  if (!text) {
    throw new AiError(t('ai.emptyResponse', { provider: 'Gemini' }), {
      code: 'empty_response',
    })
  }

  const meta = data?.usageMetadata
  const usage = normalizeUsage({
    prompt: meta?.promptTokenCount,
    // Thinking tokens are billed as output, so count them as completion.
    completion: (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0),
    total: meta?.totalTokenCount,
  })
  return { text, usage }
}

/**
 * Gemini answers a bad API key with HTTP 400 (`API_KEY_INVALID`) rather
 * than 401, so detect that case and report it as `invalid_key` — the
 * settings "Test key" button relies on that code. Everything else goes
 * through the shared mapper.
 */
export async function geminiHttpError(provider: string, res: Response): Promise<AiError> {
  // Read the body once; the shared mapper gets a stand-in that replays it.
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string; details?: { reason?: string }[] }
  } | null

  if (res.status === 400) {
    const reason = body?.error?.details?.find((d) => d.reason)?.reason
    const message = body?.error?.message ?? ''
    if (reason === 'API_KEY_INVALID' || /api key not valid/i.test(message)) {
      const base = t('ai.invalidKey', { provider })
      return new AiError(message ? `${base}: ${message}` : base, {
        code: 'invalid_key',
        status: 401,
      })
    }
  }
  const replay = {
    status: res.status,
    json: async () => {
      if (body === null) throw new Error('non-JSON body')
      return body
    },
  } as unknown as Response
  return providerHttpError(provider, replay)
}
