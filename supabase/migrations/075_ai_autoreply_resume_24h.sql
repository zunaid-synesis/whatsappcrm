-- ============================================================
-- 075_ai_autoreply_resume_24h.sql — the bot takes threads back
--
--  1. `ai_autoreply_disabled_at`: when the bot was paused on a thread
--     (handoff or an agent's "take over"). The app resumes the bot on
--     the next customer message once 24h have passed. Maintained by a
--     trigger so every writer gets it for free.
--  2. The per-conversation reply cap becomes a rolling 24h budget
--     (`ai_reply_count_reset_at`) instead of a lifetime total.
--  3. An assigned agent no longer blocks the bot: when AI auto-reply is
--     on it answers even if a human owns or replied in the thread.
-- ============================================================

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS ai_autoreply_disabled_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_reply_count_reset_at timestamptz NOT NULL DEFAULT now();

-- Threads already paused start their 24h clock now.
UPDATE conversations
  SET ai_autoreply_disabled_at = now()
  WHERE ai_autoreply_disabled AND ai_autoreply_disabled_at IS NULL;

CREATE OR REPLACE FUNCTION public.track_ai_autoreply_disabled_at()
RETURNS trigger AS $$
BEGIN
  IF NEW.ai_autoreply_disabled THEN
    IF TG_OP = 'INSERT' OR NOT OLD.ai_autoreply_disabled THEN
      NEW.ai_autoreply_disabled_at := now();
    END IF;
  ELSE
    NEW.ai_autoreply_disabled_at := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS conversations_ai_autoreply_disabled_at ON conversations;
CREATE TRIGGER conversations_ai_autoreply_disabled_at
  BEFORE INSERT OR UPDATE OF ai_autoreply_disabled ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.track_ai_autoreply_disabled_at();

-- Atomic reply-slot claim: rolling 24h budget, no assignee condition.
CREATE OR REPLACE FUNCTION public.claim_ai_reply_slot(
  conversation_id uuid,
  max_replies integer
)
RETURNS boolean AS $$
  WITH claimed AS (
    UPDATE conversations c
    SET
      ai_reply_count = CASE
        WHEN c.ai_reply_count_reset_at < now() - interval '24 hours' THEN 1
        ELSE c.ai_reply_count + 1
      END,
      ai_reply_count_reset_at = CASE
        WHEN c.ai_reply_count_reset_at < now() - interval '24 hours' THEN now()
        ELSE c.ai_reply_count_reset_at
      END
    WHERE c.id = conversation_id
      AND NOT c.ai_autoreply_disabled
      AND (
        c.ai_reply_count < max_replies
        OR c.ai_reply_count_reset_at < now() - interval '24 hours'
      )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) TO service_role;
