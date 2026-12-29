-- CC5: call scripts for the agent call screen.
--
-- A script is shown for a lead when every condition it sets matches:
--   stage_id  — the lead's stage (NULL: any stage)
--   source    — the lead's source, e.g. facebook (NULL: any source)
--   campaign  — text found in the lead's source detail, i.e. the Facebook
--               form or ad, sheet or campaign name (NULL: any)
-- The most specific match is shown first; agents can switch to the others.
-- Placeholders like {{first_name}} are filled in on screen.

CREATE TABLE IF NOT EXISTS public.call_scripts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  body        TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 10000),
  stage_id    UUID REFERENCES public.lead_stages(id) ON DELETE SET NULL,
  source      TEXT CHECK (source IS NULL OR source IN ('manual', 'import', 'facebook', 'google_sheet', 'api', 'chat', 'email')),
  campaign    TEXT CHECK (campaign IS NULL OR char_length(campaign) BETWEEN 1 AND 200),
  enabled     BOOLEAN NOT NULL DEFAULT true,
  position    INTEGER NOT NULL DEFAULT 0,
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_call_scripts_account ON public.call_scripts(account_id, position);

ALTER TABLE public.call_scripts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS call_scripts_select ON public.call_scripts;
CREATE POLICY call_scripts_select ON public.call_scripts FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.call_scripts FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.call_scripts FROM authenticated;
GRANT SELECT ON public.call_scripts TO authenticated;
GRANT ALL ON public.call_scripts TO service_role;
