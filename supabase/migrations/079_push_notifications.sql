-- ============================================================
-- 079: Web Push notifications (Sprint 5)
--
--  push_subscriptions: one row per browser / installed app that a
--    person turned notifications on for. The push service URL and the
--    two keys come from the browser's PushManager. The keys are
--    AES-GCM encrypted by the app. Rows belong to a person, not a
--    workspace: who gets a push is decided from profiles.account_id at
--    send time, so moving to another workspace needs no clean-up.
--    People can see and remove their own devices; all writes that
--    store keys go through the API (service role).
--
--  profiles.push_prefs: each person's choices (channels, which
--    conversations, hide preview, AI, quiet hours). Read and
--    validated by the app; NULL means the defaults.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE CHECK (char_length(endpoint) <= 1000),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT CHECK (user_agent IS NULL OR char_length(user_agent) <= 300),
  device_label TEXT CHECK (device_label IS NULL OR char_length(device_label) <= 80),
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx
  ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_select_own ON public.push_subscriptions
  FOR SELECT USING (user_id = auth.uid());

DROP POLICY IF EXISTS push_subscriptions_delete_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_delete_own ON public.push_subscriptions
  FOR DELETE USING (user_id = auth.uid());

REVOKE ALL ON public.push_subscriptions FROM anon;
REVOKE ALL ON public.push_subscriptions FROM authenticated;
-- Never the keys or the full endpoint.
GRANT SELECT (id, user_id, user_agent, device_label, created_at, last_used_at)
  ON public.push_subscriptions TO authenticated;
GRANT DELETE ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS push_prefs JSONB;
