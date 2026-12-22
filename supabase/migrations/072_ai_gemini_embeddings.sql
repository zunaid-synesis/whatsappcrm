-- ============================================================
-- 072_ai_gemini_embeddings.sql — choose the embeddings provider
--
-- The knowledge base's optional semantic search used to always embed
-- with OpenAI (text-embedding-3-small, 1536 dims). Accounts can now pick
-- Google Gemini instead (gemini-embedding-001, requested at 1536 dims so
-- it fits the existing vector(1536) column). Existing rows keep OpenAI.
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS embeddings_provider text NOT NULL DEFAULT 'openai';

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_embeddings_provider_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_embeddings_provider_check
  CHECK (embeddings_provider IN ('openai', 'gemini'));
