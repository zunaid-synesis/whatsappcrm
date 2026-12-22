import { AiError, type EmbeddingsProvider } from './types'
import { aiRequestTimeoutMs } from './defaults'
import { providerHttpError, toNetworkError } from './providers/shared'
import { geminiHttpError } from './providers/gemini'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

// ============================================================
// Embeddings (OpenAI or Google Gemini).
//
// Used for the knowledge base's optional semantic-search path: embed
// each chunk at ingest, and embed the query at retrieval. Anthropic has
// no embeddings endpoint, so the account supplies a (possibly separate)
// embeddings key for OpenAI or Gemini. Both produce 1536-dim vectors to
// match the `vector(1536)` column in migration 030: OpenAI's
// text-embedding-3-small natively, Gemini's gemini-embedding-001 via
// `outputDimensionality`. Vectors from the two models are NOT
// comparable — switching provider means re-embedding (Reindex).
// ============================================================

const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings'

export const EMBEDDING_MODEL = 'text-embedding-3-small'
export const EMBEDDING_DIMENSIONS = 1536

const GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001'
const GEMINI_BATCH_EMBED_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_EMBEDDING_MODEL}:batchEmbedContents`

/** `document` when indexing knowledge chunks, `query` when searching.
 *  Gemini uses it to optimise the vector for retrieval; OpenAI ignores it. */
export type EmbeddingPurpose = 'document' | 'query'

export interface EmbedOptions {
  provider?: EmbeddingsProvider
  purpose?: EmbeddingPurpose
}

// OpenAI accepts an array input; keep batches modest so a big re-index
// stays under request-size limits and partial failures are cheap.
const BATCH_SIZE = 96

interface EmbeddingResponse {
  data?: { embedding?: number[]; index?: number }[]
}

/** Format a vector for a pgvector column / RPC param: `[0.1,0.2,...]`.
 *  PostgREST casts this text literal to `vector`; a raw JS array does
 *  not cast reliably. */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}

/**
 * Embed a list of strings, preserving input order. Batched; throws
 * `AiError` on provider/network failure so callers can decide whether
 * to degrade (retrieval) or surface (ingest).
 */
export async function embedTexts(
  apiKey: string,
  inputs: string[],
  opts: EmbedOptions = {},
): Promise<number[][]> {
  if (inputs.length === 0) return []
  if (opts.provider === 'gemini') {
    return embedTextsGemini(apiKey, inputs, opts.purpose ?? 'document')
  }
  const timeoutMs = aiRequestTimeoutMs()
  const out: number[][] = []

  for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
    const batch = inputs.slice(start, start + BATCH_SIZE)

    let res: Response
    try {
      res = await fetch(OPENAI_EMBEDDINGS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: EMBEDDING_MODEL, input: batch }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) {
      throw await providerHttpError('OpenAI embeddings', res)
    }

    const data = (await res.json().catch(() => null)) as EmbeddingResponse | null
    const rows = data?.data
    if (!rows || rows.length !== batch.length) {
      throw new AiError(t('ai.embeddingsMalformed'), {
        code: 'embeddings_malformed',
      })
    }

    // Sort by index so order matches the input batch regardless of how
    // the provider returns them. Require a real numeric index — defaulting
    // a missing one to 0 would silently misalign chunks with their
    // vectors (chunk N gets chunk M's embedding), so fail loud instead.
    if (rows.some((r) => typeof r.index !== 'number')) {
      throw new AiError(t('ai.embeddingsMissingIndices'), {
        code: 'embeddings_malformed',
      })
    }
    const ordered = [...rows].sort((a, b) => a.index! - b.index!)
    for (const r of ordered) {
      if (!Array.isArray(r.embedding)) {
        throw new AiError(t('ai.embeddingsMissingVector'), {
          code: 'embeddings_malformed',
        })
      }
      out.push(r.embedding)
    }
  }

  return out
}

interface GeminiBatchEmbedResponse {
  embeddings?: { values?: number[] }[]
}

/** Scale to unit length. Gemini only normalises its full 3072-dim
 *  output; truncated (1536-dim) vectors should be normalised by the
 *  caller so cosine distances stay well-behaved. */
function normalize(vec: number[]): number[] {
  let sum = 0
  for (const v of vec) sum += v * v
  const norm = Math.sqrt(sum)
  return norm > 0 ? vec.map((v) => v / norm) : vec
}

/**
 * Gemini `batchEmbedContents`, requested at 1536 dims so the vectors fit
 * the existing pgvector column. Returns one vector per input, in order.
 */
async function embedTextsGemini(
  apiKey: string,
  inputs: string[],
  purpose: EmbeddingPurpose,
): Promise<number[][]> {
  const timeoutMs = aiRequestTimeoutMs()
  const taskType = purpose === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT'
  const out: number[][] = []

  for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
    const batch = inputs.slice(start, start + BATCH_SIZE)

    let res: Response
    try {
      res = await fetch(GEMINI_BATCH_EMBED_URL, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${GEMINI_EMBEDDING_MODEL}`,
            content: { parts: [{ text }] },
            taskType,
            outputDimensionality: EMBEDDING_DIMENSIONS,
          })),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) {
      throw await geminiHttpError('Gemini embeddings', res)
    }

    const data = (await res.json().catch(() => null)) as GeminiBatchEmbedResponse | null
    const rows = data?.embeddings
    if (!rows || rows.length !== batch.length) {
      throw new AiError(t('ai.embeddingsMalformed'), {
        code: 'embeddings_malformed',
      })
    }
    // batchEmbedContents returns results in request order (no index field).
    for (const r of rows) {
      if (!Array.isArray(r.values) || r.values.length !== EMBEDDING_DIMENSIONS) {
        throw new AiError(t('ai.embeddingsMissingVector'), {
          code: 'embeddings_malformed',
        })
      }
      out.push(normalize(r.values))
    }
  }

  return out
}
