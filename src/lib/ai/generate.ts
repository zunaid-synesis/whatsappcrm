import {
  AiError,
  type AiConfig,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
} from './types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi } from './providers/openai'
import { generateOpenAiCompatible } from './providers/openai-compatible'
import { generateAnthropic } from './providers/anthropic'
import { generateGemini } from './providers/gemini'

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
}

/** Total time all attempts (main + fallbacks) may take together. */
const FALLBACK_TOTAL_BUDGET_MS = 45_000
/** Don't start a fallback with less time than this left. */
const MIN_FALLBACK_ATTEMPT_MS = 5_000

type ProviderTarget = Pick<AiConfig, 'provider' | 'model' | 'baseUrl' | 'apiKey'>

async function callProvider(
  target: ProviderTarget,
  systemPrompt: string,
  messages: ChatMessage[],
  timeoutMs: number,
): Promise<{ text: string; usage: AiUsage | null }> {
  const providerArgs = {
    apiKey: target.apiKey,
    model: target.model,
    systemPrompt,
    messages,
    timeoutMs,
    baseUrl: target.baseUrl,
  }
  switch (target.provider) {
    case 'openai':
      return generateOpenAi(providerArgs)
    case 'openai_compatible':
      return generateOpenAiCompatible(providerArgs)
    case 'anthropic':
      return generateAnthropic(providerArgs)
    case 'gemini':
      return generateGemini(providerArgs)
    default:
      throw new AiError(`Unsupported AI provider: ${target.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
  }
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. When the main setup fails with an `AiError` (rate
 * limit, outage, timeout, rejected key…), each configured fallback is
 * tried in order; the last error is thrown if every one fails.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages } = args
  const timeoutMs = aiRequestTimeoutMs()
  const targets: ProviderTarget[] = [config, ...(config.fallbacks ?? [])]
  // One overall budget across all attempts, so a chain of slow providers
  // can't outlive the request (the WhatsApp webhook runs for at most 60s).
  const deadline = Date.now() + Math.max(timeoutMs, FALLBACK_TOTAL_BUDGET_MS)

  let lastError: unknown
  for (let attempt = 0; attempt < targets.length; attempt++) {
    const target = targets[attempt]
    const remaining = deadline - Date.now()
    if (attempt > 0 && remaining < MIN_FALLBACK_ATTEMPT_MS) break
    try {
      const result = await callProvider(
        target,
        systemPrompt,
        messages,
        attempt === 0 ? timeoutMs : Math.min(timeoutMs, remaining),
      )
      return {
        ...parseGeneration(result.text, result.usage),
        provider: target.provider,
        model: target.model,
        attempt,
      }
    } catch (err) {
      // Only provider failures fall through to the next setup; a plain
      // bug (TypeError etc.) should surface, not be masked by a retry.
      if (!(err instanceof AiError)) throw err
      lastError = err
      if (attempt < targets.length - 1) {
        console.warn(
          `[ai] ${target.provider}/${target.model} failed (${err.code}); trying fallback ${attempt + 1}`,
        )
      }
    }
  }
  throw lastError
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): Pick<GenerateResult, 'text' | 'handoff' | 'usage'> {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const text = raw.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, usage }
}
