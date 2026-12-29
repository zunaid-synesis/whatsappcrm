-- CC6 + CC7: call activity tiles, stored recordings and call QA.
--
--  account_calling.call_tiles: which tiles the Calls menu shows, in order
--    (chosen by admins in Settings → Calling). NULL: the default set.
--    Which outcomes count as connected / unreachable lives on each outcome
--    in account_calling.call_outcomes (JSON, "connected" / "unreachable").
--  calls.recording_path: the recording copied into the private
--    call-recordings bucket (account-<id>/<call id>.<ext>); recording_url
--    stays as the phone system's own link. Played through a short-lived
--    signed link for the call's agent and people with calls.qa.
--  qa_criteria: the scorecard (Settings → Calling), each scored 0..max_points.
--  call_reviews: one review per call — scores per criterion, total, comment.
--    Readable by people with calls.qa and by the agent who made the call.

ALTER TABLE public.account_calling ADD COLUMN IF NOT EXISTS call_tiles TEXT[];
GRANT SELECT (call_tiles) ON public.account_calling TO authenticated;

ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS recording_path TEXT
  CHECK (recording_path IS NULL OR recording_path ~ '^account-[0-9a-f-]{36}/[0-9a-f-]{36}\.[a-z0-9]{2,5}$');
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS recording_stored_at TIMESTAMPTZ;
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS recording_error TEXT CHECK (recording_error IS NULL OR char_length(recording_error) <= 300);
CREATE INDEX IF NOT EXISTS idx_calls_account_started ON public.calls(account_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.qa_criteria (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  label        TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  description  TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  max_points   INTEGER NOT NULL DEFAULT 5 CHECK (max_points BETWEEN 1 AND 10),
  enabled      BOOLEAN NOT NULL DEFAULT true,
  position     INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_qa_criteria_account ON public.qa_criteria(account_id, position);

CREATE TABLE IF NOT EXISTS public.call_reviews (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  call_id      UUID NOT NULL REFERENCES public.calls(id) ON DELETE CASCADE,
  agent_id     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewer_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  -- { "<criterion id>": { "label": "...", "score": 3, "max": 5 } } — labels
  -- kept so old reviews still read right after the scorecard changes.
  scores       JSONB NOT NULL DEFAULT '{}'::jsonb,
  total        INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  max_total    INTEGER NOT NULL DEFAULT 0 CHECK (max_total >= 0 AND total <= max_total),
  comment      TEXT CHECK (comment IS NULL OR char_length(comment) <= 4000),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (call_id)
);
CREATE INDEX IF NOT EXISTS idx_call_reviews_agent ON public.call_reviews(account_id, agent_id, created_at DESC);

ALTER TABLE public.qa_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.call_reviews ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS qa_criteria_select ON public.qa_criteria;
CREATE POLICY qa_criteria_select ON public.qa_criteria FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS call_reviews_select ON public.call_reviews;
CREATE POLICY call_reviews_select ON public.call_reviews FOR SELECT USING (
  public.is_account_member(account_id)
  AND (agent_id = auth.uid() OR public.has_permission(account_id, 'calls.qa'))
);
REVOKE ALL ON public.qa_criteria, public.call_reviews FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.qa_criteria, public.call_reviews FROM authenticated;
GRANT SELECT ON public.qa_criteria, public.call_reviews TO authenticated;
GRANT ALL ON public.qa_criteria, public.call_reviews TO service_role;

-- Private bucket for recordings. Only the server writes and signs links.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('call-recordings', 'call-recordings', FALSE, 104857600,
      ARRAY['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/webm', 'audio/x-m4a', 'audio/flac', 'audio/opus'])
    ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
END $$;
