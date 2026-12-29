-- CC11: "My day", the morning overview for each agent.
--
-- The overview itself is worked out live from leads, tasks and meetings.
-- This table only keeps the AI write-up for the day, so opening My day
-- again (or from the morning push) doesn't call the AI every time.

CREATE TABLE IF NOT EXISTS public.my_day (
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day           DATE NOT NULL,
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  summary       TEXT NOT NULL CHECK (char_length(summary) <= 4000),
  generated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_my_day_account ON public.my_day(account_id, day);

ALTER TABLE public.my_day ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS my_day_select ON public.my_day;
CREATE POLICY my_day_select ON public.my_day FOR SELECT USING (user_id = auth.uid() AND public.is_account_member(account_id));
REVOKE ALL ON public.my_day FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.my_day FROM authenticated;
GRANT SELECT ON public.my_day TO authenticated;
GRANT ALL ON public.my_day TO service_role;
