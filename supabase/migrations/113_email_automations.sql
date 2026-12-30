-- ============================================================
-- 113: marketing email to app users, and email automations.
--
--  emails.app_user_id / email_campaign_recipients.app_user_id: an email can go
--    to an app user who isn't a lead or contact yet (Accounts created, App users).
--  email_campaigns.audience / automation_id: who a send was for, and the
--    automation that made it.
--  email_automations: an audience (leads or app users + filters), a message
--    (template or own text) and when to send: once (now or at a time), or keep
--    sending to everyone who newly matches.
--  email_automation_sends: one row per address an automation has emailed, so
--    nobody gets the same automation twice.
-- ============================================================

ALTER TABLE public.emails ADD COLUMN IF NOT EXISTS app_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_emails_app_user ON public.emails(app_user_id, created_at DESC) WHERE app_user_id IS NOT NULL;

ALTER TABLE public.email_campaign_recipients ADD COLUMN IF NOT EXISTS app_user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.email_automations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  name          TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  audience      TEXT NOT NULL CHECK (audience IN ('leads', 'app_users')),
  filter        JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (pg_column_size(filter) <= 20000),
  subject       TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 500),
  body          TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 50000),
  body_html     TEXT CHECK (body_html IS NULL OR char_length(body_html) <= 500000),
  template_id   UUID REFERENCES public.email_templates(id) ON DELETE SET NULL,
  mode          TEXT NOT NULL CHECK (mode IN ('once', 'new')),
  send_at       TIMESTAMPTZ,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'done')),
  tz            TEXT NOT NULL DEFAULT 'UTC' CHECK (char_length(tz) <= 64),
  last_run_at   TIMESTAMPTZ,
  next_run_at   TIMESTAMPTZ,
  runs          INTEGER NOT NULL DEFAULT 0,
  emailed       INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_email_automations_account ON public.email_automations(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_automations_due ON public.email_automations(next_run_at) WHERE status = 'active';

ALTER TABLE public.email_campaigns ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT 'leads' CHECK (audience IN ('leads', 'app_users'));
ALTER TABLE public.email_campaigns ADD COLUMN IF NOT EXISTS automation_id UUID REFERENCES public.email_automations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_email_campaigns_automation ON public.email_campaigns(automation_id, created_at DESC) WHERE automation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.email_automation_sends (
  automation_id UUID NOT NULL REFERENCES public.email_automations(id) ON DELETE CASCADE,
  email         TEXT NOT NULL CHECK (char_length(email) <= 320),
  campaign_id   UUID REFERENCES public.email_campaigns(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (automation_id, email)
);

ALTER TABLE public.email_automations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_automation_sends ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_automations_select ON public.email_automations;
CREATE POLICY email_automations_select ON public.email_automations FOR SELECT USING (public.has_permission(account_id, 'email.bulk'));
DROP POLICY IF EXISTS email_automation_sends_select ON public.email_automation_sends;
CREATE POLICY email_automation_sends_select ON public.email_automation_sends FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.email_automations a WHERE a.id = automation_id AND public.has_permission(a.account_id, 'email.bulk'))
);
REVOKE ALL ON public.email_automations, public.email_automation_sends FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.email_automations, public.email_automation_sends FROM authenticated;
GRANT SELECT ON public.email_automations, public.email_automation_sends TO authenticated;
GRANT ALL ON public.email_automations, public.email_automation_sends TO service_role;
