import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { isAiProvider, type AiConfig, type AiFallback, type AiProvider, type EmbeddingsProvider } from './types'

interface AiConfigRow {
  provider: AiProvider
  model: string
  base_url: string | null
  api_key: string
  system_prompt: string | null
  is_active: boolean
  auto_reply_enabled: boolean
  auto_reply_max_per_conversation: number
  handoff_agent_id: string | null
  embeddings_api_key: string | null
  embeddings_provider: EmbeddingsProvider | null
  fallbacks: unknown
}

/** One stored fallback as it sits in `ai_configs.fallbacks` (key encrypted). */
export interface StoredAiFallback {
  provider: AiProvider
  model: string
  base_url: string | null
  api_key: string
}

/** Parse the `fallbacks` jsonb defensively — skip malformed entries. */
export function parseStoredFallbacks(raw: unknown): StoredAiFallback[] {
  if (!Array.isArray(raw)) return []
  const out: StoredAiFallback[] = []
  for (const f of raw) {
    if (!f || typeof f !== 'object') continue
    const e = f as Record<string, unknown>
    if (!isAiProvider(e.provider) || typeof e.model !== 'string' || !e.model.trim()) continue
    if (typeof e.api_key !== 'string' || !e.api_key) continue
    out.push({
      provider: e.provider,
      model: e.model,
      base_url: typeof e.base_url === 'string' && e.base_url.trim() ? e.base_url : null,
      api_key: e.api_key,
    })
  }
  return out
}

/** Decrypt stored fallbacks; one that can't be decrypted is dropped
 *  (logged) rather than breaking the main setup. */
function decryptFallbacks(raw: unknown, accountId: string): AiFallback[] {
  const out: AiFallback[] = []
  for (const f of parseStoredFallbacks(raw)) {
    try {
      out.push({ provider: f.provider, model: f.model, baseUrl: f.base_url, apiKey: decrypt(f.api_key) })
    } catch {
      console.error(
        `[ai config] a fallback key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; that fallback is skipped.`,
      )
    }
  }
  return out
}

const CONFIG_COLUMNS =
  'provider, model, base_url, api_key, system_prompt, is_active, auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id, embeddings_api_key, embeddings_provider, fallbacks'

/**
 * Load and decrypt the account's AI config for *use* (draft or
 * auto-reply). Returns `null` when there's no row or the master switch
 * (`is_active`) is off — both mean "AI is not available", which callers
 * treat identically. Throws only if the stored key can't be decrypted
 * (mismatched `ENCRYPTION_KEY`), so that distinct failure surfaces
 * rather than looking like "not configured".
 *
 * Works with any client: pass the RLS-scoped SSR client from a
 * dashboard route, or the service-role admin client from the webhook.
 */
export async function loadAiConfig(
  db: SupabaseClient,
  accountId: string,
  opts: { requireActive?: boolean } = {},
): Promise<AiConfig | null> {
  const { requireActive = true } = opts
  const { data, error } = await db
    .from('ai_configs')
    .select(CONFIG_COLUMNS)
    .eq('account_id', accountId)
    .maybeSingle()

  if (error) throw error
  if (!data) return null

  const row = data as AiConfigRow
  // The Playground passes requireActive:false so an admin can test the
  // agent before flipping the master switch on.
  if (requireActive && !row.is_active) return null
  // Defensive: the column is NOT NULL, but a partial write / manual DB
  // edit could leave it empty. Treat a missing key as "not configured"
  // rather than letting decrypt() throw on null.
  if (!row.api_key) return null

  // The embeddings key is optional and independent of the chat key —
  // a corrupt/undecryptable one should downgrade to lexical KB, not
  // take down draft/auto-reply, so decrypt failures are swallowed here.
  let embeddingsApiKey: string | null = null
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key)
    } catch {
      // Not silent — a rotated/mismatched ENCRYPTION_KEY here means
      // semantic search quietly stops working, so leave a breadcrumb.
      console.error(
        `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; semantic search is disabled until it is re-entered.`,
      )
      embeddingsApiKey = null
    }
  }

  return {
    provider: row.provider,
    model: row.model,
    baseUrl: row.base_url,
    apiKey: decrypt(row.api_key),
    systemPrompt: row.system_prompt,
    isActive: row.is_active,
    autoReplyEnabled: row.auto_reply_enabled,
    autoReplyMaxPerConversation: row.auto_reply_max_per_conversation,
    handoffAgentId: row.handoff_agent_id,
    embeddingsApiKey,
    embeddingsProvider: row.embeddings_provider === 'gemini' ? 'gemini' : 'openai',
    fallbacks: decryptFallbacks(row.fallbacks, accountId),
  }
}

/**
 * Load + decrypt just the embeddings key, independent of `is_active`.
 * Used by the knowledge-base ingest routes so the KB gets embedded (and
 * semantic search works) whenever an embeddings key is present, even if
 * the assistant's master switch is currently off.
 *
 * Returns `{ key, corrupt }`: `key` is null when there's no key OR it
 * can't be decrypted; `corrupt` distinguishes those cases so callers can
 * warn ("a key is set but unusable") rather than silently indexing
 * lexical-only and reporting success.
 */
export async function loadEmbeddingsKey(
  db: SupabaseClient,
  accountId: string,
): Promise<{ key: string | null; corrupt: boolean; provider: EmbeddingsProvider }> {
  const { data, error } = await db
    .from('ai_configs')
    .select('embeddings_api_key, embeddings_provider')
    .eq('account_id', accountId)
    .maybeSingle()
  const provider: EmbeddingsProvider = data?.embeddings_provider === 'gemini' ? 'gemini' : 'openai'
  if (error || !data?.embeddings_api_key) return { key: null, corrupt: false, provider }
  try {
    return { key: decrypt(data.embeddings_api_key), corrupt: false, provider }
  } catch {
    console.error(
      `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY.`,
    )
    return { key: null, corrupt: true, provider }
  }
}
