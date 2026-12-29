-- Softphone connection per person.
--
-- The phone system tracks calls per user, so each agent has their own
-- connection: their user id / extension on the phone system and their own
-- API key (and secret, if the provider uses one). Keys are AES-GCM
-- encrypted by the app and never sent back to the browser.
--
--  phone_connections: one per member. Only the service role reads it; the
--    app shows people whether a connection exists, never the key.
--  account_calling.self_setup: members may set up their own connection
--    (otherwise only people with phone.manage_others can).
--  calls: external_call_id, direction, answered/ended times, length and
--    recording link, filled in by call events the phone system sends
--    (POST /api/phone/events). phone_connection_id ties the call to the
--    agent whose connection it came from.
--  Permission phone.manage_others: set up other people's connections.
--    Admin and Team lead get it; owners and admins always have it.

CREATE TABLE IF NOT EXISTS public.phone_connections (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider         TEXT CHECK (provider IS NULL OR char_length(provider) <= 40),
  external_user_id TEXT CHECK (external_user_id IS NULL OR external_user_id ~ '^[A-Za-z0-9_.@+*#:-]{1,128}$'),
  api_key_enc      TEXT,
  api_key_hint     TEXT CHECK (api_key_hint IS NULL OR char_length(api_key_hint) <= 8),
  api_secret_enc   TEXT,
  enabled          BOOLEAN NOT NULL DEFAULT true,
  updated_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_event_at    TIMESTAMPTZ,
  UNIQUE (account_id, user_id)
);
-- Call events name the agent by their phone-system user id: one person each.
CREATE UNIQUE INDEX IF NOT EXISTS idx_phone_connections_external
  ON public.phone_connections(account_id, lower(external_user_id)) WHERE external_user_id IS NOT NULL;

ALTER TABLE public.phone_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.phone_connections FROM anon, authenticated;
GRANT ALL ON public.phone_connections TO service_role;

ALTER TABLE public.account_calling ADD COLUMN IF NOT EXISTS self_setup BOOLEAN NOT NULL DEFAULT true;
GRANT SELECT (self_setup) ON public.account_calling TO authenticated;

ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS external_call_id TEXT CHECK (external_call_id IS NULL OR char_length(external_call_id) <= 200);
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS direction TEXT CHECK (direction IS NULL OR direction IN ('outbound', 'inbound'));
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS answered_at TIMESTAMPTZ;
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds BETWEEN 0 AND 86400);
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS recording_url TEXT CHECK (recording_url IS NULL OR (char_length(recording_url) <= 2000 AND recording_url ~ '^https://'));
ALTER TABLE public.calls ADD COLUMN IF NOT EXISTS phone_connection_id UUID REFERENCES public.phone_connections(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_calls_external ON public.calls(account_id, external_call_id) WHERE external_call_id IS NOT NULL;

-- The new permission for the ready roles.
CREATE OR REPLACE FUNCTION public.seed_account_roles(p_account_id UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO account_roles (account_id, name, description, base_role, permissions, system_key, position)
  VALUES
    (p_account_id, 'Admin', 'Everything, including settings and members.', 'admin',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view'], 'admin', 0),
    (p_account_id, 'Team lead', 'Sees every lead, assigns and pulls back leads, reviews calls.', 'agent',
      ARRAY['leads.view_all','leads.assign','leads.filter','leads.export','calls.view_all','calls.qa','phone.manage_others','tasks.view_team','email.bulk','leaderboard.view'], 'team_lead', 1),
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
   SET permissions = array_append(permissions, 'phone.manage_others')
 WHERE system_key IN ('admin', 'team_lead')
   AND NOT ('phone.manage_others' = ANY (permissions));
