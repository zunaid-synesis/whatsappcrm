-- Sprint 9: AI daily meeting summary.
--
-- meeting_digests: one row per person per local day. Caches the AI
-- summary (regenerated when the day's meetings change or on Refresh)
-- and records when the morning push went out, so it goes once a day.
-- Rows belong to a person (user_id), like calendar_connections.

CREATE TABLE IF NOT EXISTS meeting_digests (
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day           DATE NOT NULL,
  tz            TEXT NOT NULL,
  meetings_hash TEXT,
  content       JSONB,
  generated_at  TIMESTAMPTZ,
  pushed_at     TIMESTAMPTZ,
  PRIMARY KEY (user_id, day)
);

ALTER TABLE meeting_digests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_digests_own_select ON meeting_digests;
CREATE POLICY meeting_digests_own_select ON meeting_digests
  FOR SELECT TO authenticated USING (user_id = auth.uid());

REVOKE ALL ON meeting_digests FROM anon, authenticated;
GRANT SELECT ON meeting_digests TO authenticated;
GRANT ALL ON meeting_digests TO service_role;

CREATE INDEX IF NOT EXISTS idx_meeting_digests_day ON meeting_digests(day);
