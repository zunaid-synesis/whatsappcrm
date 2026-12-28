-- CC10: Mixpanel and other data sources.
--
--  data_sources: one Mixpanel connection and one generic webhook per
--    workspace. Secrets are AES-GCM encrypted by the app; the webhook token
--    is stored only as a SHA-256 hash.
--  activity_fields: the fields admins build from app activity ("App
--    installed", "Meetings conducted", "First meeting time", ...).
--  lead_source_ids: which Mixpanel user (distinct_id) each lead is, plus the
--    profile properties the fields need.
--  activity_events: the app events matched to a lead (only the event names
--    the fields use), from Mixpanel or the webhook.
--  lead_activity: each field's current value per lead, for the lead screen,
--    filters (CC8) and the morning overview (CC11).
--  leads.app_user_id: the lead's id in the app, when Mixpanel matches on it.

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS app_user_id TEXT
  CHECK (app_user_id IS NULL OR char_length(app_user_id) <= 200);
CREATE INDEX IF NOT EXISTS idx_leads_app_user_id ON public.leads(account_id, app_user_id) WHERE app_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.data_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('mixpanel', 'webhook')),
  enabled BOOLEAN NOT NULL DEFAULT false,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  secret_enc TEXT,
  token_hash TEXT UNIQUE,
  sync_every_minutes INT NOT NULL DEFAULT 60 CHECK (sync_every_minutes BETWEEN 15 AND 1440),
  next_sync_at TIMESTAMPTZ,
  events_cursor DATE,
  last_sync_at TIMESTAMPTZ,
  last_error TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  last_stats JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_data_sources_due ON public.data_sources(next_sync_at) WHERE enabled;

CREATE TABLE IF NOT EXISTS public.activity_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
  kind TEXT NOT NULL CHECK (kind IN ('happened', 'count', 'first_time', 'last_time', 'event_property', 'profile_property')),
  event_name TEXT CHECK (event_name IS NULL OR char_length(event_name) <= 200),
  property TEXT CHECK (property IS NULL OR char_length(property) <= 200),
  lookback_days INT CHECK (lookback_days IS NULL OR lookback_days BETWEEN 1 AND 3650),
  position INT NOT NULL DEFAULT 0,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (kind = 'profile_property' OR event_name IS NOT NULL),
  CHECK (kind NOT IN ('event_property', 'profile_property') OR property IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_activity_fields_account ON public.activity_fields(account_id, position);

CREATE TABLE IF NOT EXISTS public.lead_source_ids (
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES public.data_sources(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  external_id TEXT CHECK (external_id IS NULL OR char_length(external_id) <= 300),
  profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  matched_at TIMESTAMPTZ,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (lead_id, source_id)
);
CREATE INDEX IF NOT EXISTS idx_lead_source_ids_external ON public.lead_source_ids(source_id, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.activity_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source_id UUID NOT NULL REFERENCES public.data_sources(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL CHECK (char_length(external_id) <= 300),
  name TEXT NOT NULL CHECK (char_length(name) <= 200),
  occurred_at TIMESTAMPTZ NOT NULL,
  properties JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_activity_events_lead ON public.activity_events(lead_id, name, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.lead_activity (
  lead_id UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  field_id UUID NOT NULL REFERENCES public.activity_fields(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  value_bool BOOLEAN,
  value_num NUMERIC,
  value_time TIMESTAMPTZ,
  value_text TEXT CHECK (value_text IS NULL OR char_length(value_text) <= 1000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (lead_id, field_id)
);
CREATE INDEX IF NOT EXISTS idx_lead_activity_field ON public.lead_activity(field_id);

-- Members read fields and values; connections (with secrets) only through the app.
ALTER TABLE public.data_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_source_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activity ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS activity_fields_select ON public.activity_fields;
CREATE POLICY activity_fields_select ON public.activity_fields FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS activity_events_select ON public.activity_events;
CREATE POLICY activity_events_select ON public.activity_events FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS lead_activity_select ON public.lead_activity;
CREATE POLICY lead_activity_select ON public.lead_activity FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.data_sources, public.lead_source_ids FROM anon, authenticated;
REVOKE ALL ON public.activity_fields, public.activity_events, public.lead_activity FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.activity_fields, public.activity_events, public.lead_activity FROM authenticated;
GRANT SELECT ON public.activity_fields, public.activity_events, public.lead_activity TO authenticated;
GRANT ALL ON public.data_sources, public.activity_fields, public.lead_source_ids, public.activity_events, public.lead_activity TO service_role;
