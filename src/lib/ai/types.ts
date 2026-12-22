// ============================================================
// Shared types for the AI reply assistant (bring-your-own-key).
//
// One small provider-agnostic surface so the inbox draft route and the
// inbound auto-reply bot both talk to `generateReply` without caring
// whether the account is on OpenAI or Anthropic.
// ============================================================

export const AI_PROVIDERS = ['openai', 'anthropic', 'gemini', 'openai_compatible'] as const

export type AiProvider = (typeof AI_PROVIDERS)[number]

/** Narrow an untrusted request value to a supported provider. */
export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value)
}

/** Who embeds the knowledge base for semantic search. Independent of
 *  the chat provider (Anthropic has no embeddings API). */
export const EMBEDDINGS_PROVIDERS = ['openai', 'gemini'] as const

export type EmbeddingsProvider = (typeof EMBEDDINGS_PROVIDERS)[number]

export function isEmbeddingsProvider(value: unknown): value is EmbeddingsProvider {
  return typeof value === 'string' && (EMBEDDINGS_PROVIDERS as readonly string[]).includes(value)
}

/** Most backup setups an account can keep besides its main one. */
export const MAX_AI_FALLBACKS = 2

/**
 * A backup provider setup, tried in order when the main one fails
 * (rate limit, outage, timeout, revoked key…). Decrypted, ready to use.
 */
export interface AiFallback {
  provider: AiProvider
  model: string
  baseUrl: string | null
  apiKey: string
}

/**
 * Account AI setup, decrypted and ready to use. Produced by
 * `loadAiConfig` — `apiKey` is the plaintext BYO provider key
 * (stored AES-256-GCM-encrypted at rest).
 */
export interface AiConfig {
  provider: AiProvider
  model: string
  /** Base URL for OpenAI-compatible providers; null for native providers. */
  baseUrl: string | null
  apiKey: string
  systemPrompt: string | null
  isActive: boolean
  autoReplyEnabled: boolean
  autoReplyMaxPerConversation: number
  /** Where auto-reply hands a conversation off when the model bails: an
   *  agent's `auth.users.id`, or null to leave it unassigned (drop into
   *  the shared queue). */
  handoffAgentId: string | null
  /** Optional OpenAI-compatible key for embeddings. When set, the
   *  knowledge base is embedded and semantic retrieval turns on; when
   *  null, retrieval falls back to lexical full-text search. */
  embeddingsApiKey: string | null
  /** Which API `embeddingsApiKey` belongs to. Defaults to OpenAI. */
  embeddingsProvider?: EmbeddingsProvider
  /** Backup setups tried in order when the main provider fails. */
  fallbacks?: AiFallback[]
}

/** A single conversation turn in the shape both providers accept. */
export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * Token counts for one provider call, normalized across OpenAI
 * (`prompt`/`completion`) and Anthropic (`input`/`output`). Null when
 * the provider didn't return usage. Logged to `ai_usage_log`.
 */
export interface AiUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Raw text + usage a provider adapter returns before handoff parsing. */
export interface ProviderResult {
  text: string
  usage: AiUsage | null
}

/** Outcome of a generation call. */
export interface GenerateResult {
  /** The reply text, with any handoff sentinel stripped. */
  text: string
  /** True when the model asked to hand off to a human (auto-reply mode). */
  handoff: boolean
  /** Provider token usage for this call, or null when unavailable. */
  usage: AiUsage | null
  /** Which setup actually produced the reply (main or a fallback). */
  provider: AiProvider
  model: string
  /** 0 = main setup; 1+ = that fallback. */
  attempt: number
}

/**
 * Typed error for every AI failure mode. `status` maps cleanly to an
 * HTTP response in the draft route; `code` lets the UI/tests branch
 * (invalid_key vs rate_limited vs timeout, etc.).
 */
export class AiError extends Error {
  readonly code: string
  readonly status: number
  constructor(message: string, opts: { code?: string; status?: number } = {}) {
    super(message)
    this.name = 'AiError'
    this.code = opts.code ?? 'ai_error'
    this.status = opts.status ?? 502
  }
}
