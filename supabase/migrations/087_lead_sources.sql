-- Sprint 11: lead sources (Facebook Lead Ads, Google Sheets) and alerts.
--
--  lead_source_accounts: one connected Facebook Page / Google account per
--    workspace and provider. Tokens are encrypted by the app.
--  lead_sources: one row per Facebook lead form or Google Sheet tab, with
--    its rules (on/off, starting stage, owner, tag) and sync health.
--  notifications: a 'lead_new' type with a link to the lead.

CREATE TABLE IF NOT EXISTS public.lead_source_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('facebook', 'google')),
  external_id TEXT,              -- Facebook Page id
  external_name TEXT,            -- Page name / Google email
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT,
  token_expires_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error')),
  last_error TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, provider)
);
CREATE INDEX IF NOT EXISTS idx_lead_source_accounts_page
  ON public.lead_source_accounts(provider, external_id);

CREATE TABLE IF NOT EXISTS public.lead_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('facebook_form', 'google_sheet')),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  external_id TEXT NOT NULL,     -- lead form id / spreadsheet id
  sheet_name TEXT NOT NULL DEFAULT '' CHECK (char_length(sheet_name) <= 200),
  enabled BOOLEAN NOT NULL DEFAULT true,
  stage_id UUID REFERENCES public.lead_stages(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  tag_id UUID REFERENCES public.tags(id) ON DELETE SET NULL,
  mapping JSONB NOT NULL DEFAULT '{}'::jsonb,   -- sheet: { headers, targets }
  last_synced_at TIMESTAMPTZ,
  last_lead_at TIMESTAMPTZ,
  last_error TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  imported_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, kind, external_id, sheet_name)
);
CREATE INDEX IF NOT EXISTS idx_lead_sources_account ON public.lead_sources(account_id);

-- Leads can point back at the source that created them.
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS source_id UUID REFERENCES public.lead_sources(id) ON DELETE SET NULL;

ALTER TABLE public.lead_source_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_sources ENABLE ROW LEVEL SECURITY;

-- Tokens never leave the server: members get no direct access to the
-- accounts table; sources are readable (no secrets in them).
REVOKE ALL ON public.lead_source_accounts FROM anon, authenticated;
GRANT ALL ON public.lead_source_accounts TO service_role;

DROP POLICY IF EXISTS "Members read lead sources" ON public.lead_sources;
CREATE POLICY "Members read lead sources" ON public.lead_sources
  FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.lead_sources FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.lead_sources FROM authenticated;
GRANT SELECT ON public.lead_sources TO authenticated;
GRANT ALL ON public.lead_sources TO service_role;

-- New-lead alerts.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'meeting_booked', 'meeting_rescheduled', 'meeting_cancelled', 'lead_new'));
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS lead_id UUID REFERENCES public.leads(id) ON DELETE CASCADE;
