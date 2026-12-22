-- ============================================================
-- 073_ai_fallbacks.sql — backup AI setups
--
-- Up to two extra provider setups tried in order when the main one
-- fails (rate limit, outage, timeout, rejected key). Each element:
--   { "provider": text, "model": text, "base_url": text|null,
--     "api_key": text }   -- api_key AES-256-GCM-encrypted by the app
-- ============================================================

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS fallbacks jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_fallbacks_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_fallbacks_check
  CHECK (jsonb_typeof(fallbacks) = 'array' AND jsonb_array_length(fallbacks) <= 2);
