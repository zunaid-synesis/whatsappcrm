-- App users: every account created in your app, synced from Mixpanel
-- (all profiles) or read from your own Postgres / MySQL database, with
-- the events you pick (app opened, meeting started, meeting length,
-- transcript, recording...). Each app user is linked to a lead when the
-- phone or email matches; no lead is created unless someone asks.

-- 1. A new connection kind: your database, read on a schedule (read-only).
ALTER TABLE public.data_sources DROP CONSTRAINT IF EXISTS data_sources_kind_check;
ALTER TABLE public.data_sources ADD CONSTRAINT data_sources_kind_check CHECK (kind IN ('mixpanel', 'webhook', 'database'));
-- What to pull for the App users menu, and where the last sync stopped.
ALTER TABLE public.data_sources ADD COLUMN IF NOT EXISTS app_config JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.data_sources ADD COLUMN IF NOT EXISTS app_state JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. App users and their events.
CREATE TABLE IF NOT EXISTS public.app_users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source         TEXT NOT NULL CHECK (source IN ('mixpanel', 'database')),
  external_id    TEXT NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 200),
  name           TEXT CHECK (name IS NULL OR char_length(name) <= 200),
  email          TEXT CHECK (email IS NULL OR char_length(email) <= 320),
  phone          TEXT CHECK (phone IS NULL OR char_length(phone) <= 40),
  signed_up_at   TIMESTAMPTZ,
  last_seen_at   TIMESTAMPTZ,
  properties     JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (octet_length(properties::text) <= 20000),
  lead_id        UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  link_checked_at TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_app_users_signed_up ON public.app_users(account_id, signed_up_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_app_users_last_seen ON public.app_users(account_id, last_seen_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_app_users_lead ON public.app_users(lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_app_users_unlinked ON public.app_users(account_id, link_checked_at NULLS FIRST) WHERE lead_id IS NULL;

CREATE TABLE IF NOT EXISTS public.app_user_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  app_user_id       UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  external_id       TEXT NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 200),
  name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  occurred_at       TIMESTAMPTZ NOT NULL,
  duration_seconds  NUMERIC(12, 2) CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  recording_url     TEXT CHECK (recording_url IS NULL OR (char_length(recording_url) <= 2000 AND recording_url ~ '^https://')),
  transcript        TEXT CHECK (transcript IS NULL OR char_length(transcript) <= 200000),
  properties        JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (octet_length(properties::text) <= 20000),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (app_user_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_app_user_events_user ON public.app_user_events(app_user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_user_events_account ON public.app_user_events(account_id, occurred_at);

ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_user_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_users_select ON public.app_users;
CREATE POLICY app_users_select ON public.app_users FOR SELECT USING (public.has_permission(account_id, 'app_users.view'));
DROP POLICY IF EXISTS app_user_events_select ON public.app_user_events;
CREATE POLICY app_user_events_select ON public.app_user_events FOR SELECT USING (public.has_permission(account_id, 'app_users.view'));
REVOKE ALL ON public.app_users, public.app_user_events FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.app_users, public.app_user_events FROM authenticated;
GRANT SELECT ON public.app_users, public.app_user_events TO authenticated;
GRANT ALL ON public.app_users, public.app_user_events TO service_role;

-- 3. Leads made from an app user say so.
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_source_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_source_check
  CHECK (source IN ('manual', 'import', 'facebook', 'google_sheet', 'api', 'chat', 'email', 'app'));
ALTER TABLE public.call_scripts DROP CONSTRAINT IF EXISTS call_scripts_source_check;
ALTER TABLE public.call_scripts ADD CONSTRAINT call_scripts_source_check
  CHECK (source IS NULL OR source IN ('manual', 'import', 'facebook', 'google_sheet', 'api', 'chat', 'email', 'app'));

-- 4. The new permission "View app users" for the ready Admin and Team lead roles.
CREATE OR REPLACE FUNCTION public.seed_account_roles(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO account_roles (account_id, name, description, base_role, permissions, system_key, position)
  VALUES
    (p_account_id, 'Admin', 'Everything, including settings and members.', 'admin',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view','app_users.view'], 'admin', 0),
    (p_account_id, 'Team lead', 'Sees every lead, assigns and pulls back leads, reviews calls.', 'agent',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view','app_users.view'], 'team_lead', 1),
    (p_account_id, 'Agent', 'Works only their own leads, calls and tasks.', 'agent',
      ARRAY['leaderboard.view'], 'agent', 2),
    (p_account_id, 'Viewer', 'Read-only.', 'viewer',
      ARRAY['leads.view_all','calls.view_all'], 'viewer', 3)
  ON CONFLICT DO NOTHING;
END;
$$;
ALTER FUNCTION public.seed_account_roles(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.seed_account_roles(UUID) FROM PUBLIC, anon, authenticated;

UPDATE public.account_roles
   SET permissions = array_append(permissions, 'app_users.view')
 WHERE system_key IN ('admin', 'team_lead')
   AND NOT ('app_users.view' = ANY (permissions));
