-- Sprint 10: Leads.
--
-- lead_stages: each workspace's own lead stages (open / won / lost).
-- leads:       one row per lead, from any source. Linked to a contact
--              when the lead has a usable phone (or a matching email),
--              so chats, calls and meetings stay together. owner_id NULL
--              = in the unassigned pool.
-- lead_events: history of a lead (created, stage and owner changes,
--              notes, conversion, repeat submissions).
--
-- Reads go through RLS for workspace members; all writes go through
-- the server (service role).

CREATE TABLE IF NOT EXISTS public.lead_stages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  color       TEXT NOT NULL DEFAULT '#3b82f6' CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  position    INTEGER NOT NULL DEFAULT 0,
  kind        TEXT NOT NULL DEFAULT 'open' CHECK (kind IN ('open', 'won', 'lost')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_stages_account ON public.lead_stages(account_id, position);

CREATE TABLE IF NOT EXISTS public.leads (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id        UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id        UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  stage_id          UUID NOT NULL REFERENCES public.lead_stages(id) ON DELETE RESTRICT,
  owner_id          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name              TEXT CHECK (name IS NULL OR char_length(name) <= 200),
  phone             TEXT CHECK (phone IS NULL OR char_length(phone) <= 40),
  email             TEXT CHECK (email IS NULL OR char_length(email) <= 320),
  company           TEXT CHECK (company IS NULL OR char_length(company) <= 200),
  source            TEXT NOT NULL DEFAULT 'manual'
                    CHECK (source IN ('manual', 'import', 'facebook', 'google_sheet', 'api')),
  source_detail     TEXT CHECK (source_detail IS NULL OR char_length(source_detail) <= 200),
  source_ref        TEXT CHECK (source_ref IS NULL OR char_length(source_ref) <= 300),
  answers           JSONB NOT NULL DEFAULT '{}'::jsonb,
  value             NUMERIC(12, 2),
  currency          TEXT CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  follow_up_at      TIMESTAMPTZ,
  deal_id           UUID REFERENCES public.deals(id) ON DELETE SET NULL,
  created_by        UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  claimed_at        TIMESTAMPTZ,
  stage_changed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leads_account_created ON public.leads(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_account_stage ON public.leads(account_id, stage_id);
CREATE INDEX IF NOT EXISTS idx_leads_account_owner ON public.leads(account_id, owner_id);
CREATE INDEX IF NOT EXISTS idx_leads_contact ON public.leads(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_follow_up ON public.leads(account_id, follow_up_at) WHERE follow_up_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_leads_email ON public.leads(account_id, lower(email)) WHERE email IS NOT NULL;
-- An external lead (a Facebook lead id, a sheet row) is imported once.
CREATE UNIQUE INDEX IF NOT EXISTS leads_source_ref_unique
  ON public.leads(account_id, source, source_ref) WHERE source_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.lead_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     UUID NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('created', 'stage', 'owner', 'note', 'converted', 'repeat', 'edited')),
  from_value  TEXT,
  to_value    TEXT,
  body        TEXT CHECK (body IS NULL OR char_length(body) <= 5000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_events_lead ON public.lead_events(lead_id, created_at DESC);

ALTER TABLE public.lead_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_stages_select ON public.lead_stages;
CREATE POLICY lead_stages_select ON public.lead_stages FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS leads_select ON public.leads;
CREATE POLICY leads_select ON public.leads FOR SELECT USING (public.is_account_member(account_id));
DROP POLICY IF EXISTS lead_events_select ON public.lead_events;
CREATE POLICY lead_events_select ON public.lead_events FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.lead_stages, public.leads, public.lead_events FROM anon, authenticated;
GRANT SELECT ON public.lead_stages, public.leads, public.lead_events TO authenticated;
GRANT ALL ON public.lead_stages, public.leads, public.lead_events TO service_role;
