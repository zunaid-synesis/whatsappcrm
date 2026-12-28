-- Duplicate detection and merging.
--
-- Part 1: a workspace default country for reading phone numbers
-- ("01712345678" = +8801712345678 in Bangladesh). NULL = no national
-- rules (only numbers with + or 00 are read as international).

ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS default_country TEXT DEFAULT 'BD';
ALTER TABLE public.accounts DROP CONSTRAINT IF EXISTS accounts_default_country_check;
ALTER TABLE public.accounts ADD CONSTRAINT accounts_default_country_check
  CHECK (default_country IS NULL OR default_country IN ('BD'));

-- Part 2: duplicate suggestions. One row per pair of contacts or pair of
-- leads, stored once (a < b). Records are referenced with real foreign
-- keys so a deleted record takes its suggestions with it.
CREATE TABLE IF NOT EXISTS public.duplicate_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('contact', 'lead')),
  contact_a UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  contact_b UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  lead_a UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  lead_b UUID REFERENCES public.leads(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('phone', 'shared_phone', 'email', 'role_email', 'chat_phone', 'chat_email', 'lead_link')),
  strength TEXT NOT NULL CHECK (strength IN ('strong', 'possible')),
  confidence SMALLINT NOT NULL DEFAULT 50 CHECK (confidence BETWEEN 0 AND 100),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'merged', 'not_duplicate')),
  -- Phone/email keys of both records when suggested: a pair marked "not a
  -- duplicate" is suggested again only when these change.
  signature TEXT NOT NULL DEFAULT '',
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- AI's one-line reason and suggested record to keep (possible matches).
  ai_reason TEXT,
  ai_keep UUID,
  snoozed_until TIMESTAMPTZ,
  decided_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT duplicate_suggestions_pair_check CHECK (
    (kind = 'contact' AND contact_a IS NOT NULL AND contact_b IS NOT NULL AND contact_a < contact_b AND lead_a IS NULL AND lead_b IS NULL)
    OR (kind = 'lead' AND lead_a IS NOT NULL AND lead_b IS NOT NULL AND lead_a < lead_b AND contact_a IS NULL AND contact_b IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS duplicate_suggestions_contact_pair
  ON public.duplicate_suggestions (account_id, contact_a, contact_b) WHERE kind = 'contact';
CREATE UNIQUE INDEX IF NOT EXISTS duplicate_suggestions_lead_pair
  ON public.duplicate_suggestions (account_id, lead_a, lead_b) WHERE kind = 'lead';
CREATE INDEX IF NOT EXISTS duplicate_suggestions_open
  ON public.duplicate_suggestions (account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS duplicate_suggestions_contact_b ON public.duplicate_suggestions (contact_b) WHERE contact_b IS NOT NULL;
CREATE INDEX IF NOT EXISTS duplicate_suggestions_lead_b ON public.duplicate_suggestions (lead_b) WHERE lead_b IS NOT NULL;

-- Members read; every change goes through the server (service role).
ALTER TABLE public.duplicate_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS duplicate_suggestions_select ON public.duplicate_suggestions;
CREATE POLICY duplicate_suggestions_select ON public.duplicate_suggestions
  FOR SELECT USING (public.is_account_member(account_id));

-- Lead phone lookups in any saved spelling.
CREATE INDEX IF NOT EXISTS leads_account_phone ON public.leads (account_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_account_email_lower ON public.leads (account_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_account_email_lower ON public.contacts (account_id, lower(email)) WHERE email IS NOT NULL;
