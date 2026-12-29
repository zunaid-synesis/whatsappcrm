-- CC13: leaderboard targets and incentive rules.
--
-- The rankings themselves are worked out live from leads and calls.
-- Admins set targets (per metric and period, for everyone or one person)
-- and write incentive rules that are shown on the board. The CRM never
-- pays anything out; incentives are text for the team to read.

CREATE TABLE IF NOT EXISTS public.leaderboard_targets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  metric      TEXT NOT NULL CHECK (metric IN ('won', 'value', 'calls', 'connected')),
  period      TEXT NOT NULL CHECK (period IN ('day', 'week', 'month')),
  -- NULL: the target for each person; a user: that person's own target.
  user_id     UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  target      NUMERIC(14, 2) NOT NULL CHECK (target > 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS leaderboard_targets_unique
  ON public.leaderboard_targets(account_id, metric, period, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE IF NOT EXISTS public.leaderboard_incentives (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  title        TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  description  TEXT CHECK (description IS NULL OR char_length(description) <= 1000),
  metric       TEXT CHECK (metric IS NULL OR metric IN ('won', 'value', 'calls', 'connected', 'win_rate')),
  period       TEXT CHECK (period IS NULL OR period IN ('day', 'week', 'month')),
  active       BOOLEAN NOT NULL DEFAULT true,
  position     INTEGER NOT NULL DEFAULT 0,
  created_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leaderboard_incentives_account ON public.leaderboard_incentives(account_id, position);

ALTER TABLE public.leaderboard_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leaderboard_incentives ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leaderboard_targets_select ON public.leaderboard_targets;
CREATE POLICY leaderboard_targets_select ON public.leaderboard_targets FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS leaderboard_incentives_select ON public.leaderboard_incentives;
CREATE POLICY leaderboard_incentives_select ON public.leaderboard_incentives FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.leaderboard_targets, public.leaderboard_incentives FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.leaderboard_targets, public.leaderboard_incentives FROM authenticated;
GRANT SELECT ON public.leaderboard_targets, public.leaderboard_incentives TO authenticated;
GRANT ALL ON public.leaderboard_targets, public.leaderboard_incentives TO service_role;
