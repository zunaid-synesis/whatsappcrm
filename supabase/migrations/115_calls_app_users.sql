-- Calls to people from Accounts created (app users).
-- A call can now be about an app user who has no contact or lead yet,
-- so the call list and the person's panel can show who was called.

ALTER TABLE public.calls
  ADD COLUMN IF NOT EXISTS app_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_calls_app_user
  ON public.calls(app_user_id, started_at DESC)
  WHERE app_user_id IS NOT NULL;
