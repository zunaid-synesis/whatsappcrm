-- ============================================================
-- 074_ai_reply_cap_raise.sql — let the auto-reply bot carry longer chats
--
-- The per-conversation auto-reply cap was 1..20 with a default of 3, so
-- the bot went quiet after three answers. Allow up to 200 and default
-- new configs to 50. Configs still on the old default (3) move to 50.
-- ============================================================

ALTER TABLE ai_configs
  DROP CONSTRAINT IF EXISTS ai_configs_auto_reply_max_per_conversation_check;

ALTER TABLE ai_configs
  ADD CONSTRAINT ai_configs_auto_reply_max_per_conversation_check
  CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 200);

ALTER TABLE ai_configs
  ALTER COLUMN auto_reply_max_per_conversation SET DEFAULT 50;

UPDATE ai_configs
  SET auto_reply_max_per_conversation = 50
  WHERE auto_reply_max_per_conversation = 3;
