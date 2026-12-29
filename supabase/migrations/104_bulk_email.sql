-- CC12: bulk email from a lead list or saved filter.
--
--  email_config.daily_limit: the most bulk emails the workspace sends a day.
--  email_suppressions: the do-not-email list (unsubscribes, bounces, added
--    by hand). Bulk sends always skip these addresses.
--  email_campaigns: one bulk send (subject, message, counts, status).
--  email_campaign_recipients: one row per person, queued then sent in
--    batches by the cron; skipped people keep the reason.
--  emails.campaign_id: the sent copy on each person's email log.

ALTER TABLE public.email_config ADD COLUMN IF NOT EXISTS daily_limit INTEGER NOT NULL DEFAULT 300
  CHECK (daily_limit BETWEEN 1 AND 100000);

CREATE TABLE IF NOT EXISTS public.email_suppressions (
  account_id  UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  email       TEXT NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 320),
  reason      TEXT NOT NULL CHECK (reason IN ('unsubscribed', 'bounced', 'manual')),
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, email)
);

CREATE TABLE IF NOT EXISTS public.email_campaigns (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  subject      TEXT NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 1 AND 500),
  body         TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 50000),
  status       TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done', 'cancelled', 'failed')),
  total        INTEGER NOT NULL DEFAULT 0,
  sent         INTEGER NOT NULL DEFAULT 0,
  failed       INTEGER NOT NULL DEFAULT 0,
  skipped      INTEGER NOT NULL DEFAULT 0,
  error        TEXT CHECK (error IS NULL OR char_length(error) <= 500),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_email_campaigns_account ON public.email_campaigns(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_campaigns_sending ON public.email_campaigns(status) WHERE status = 'sending';

CREATE TABLE IF NOT EXISTS public.email_campaign_recipients (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id  UUID NOT NULL REFERENCES public.email_campaigns(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  lead_id      UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  contact_id   UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  email        TEXT NOT NULL CHECK (char_length(email) <= 320),
  name         TEXT CHECK (name IS NULL OR char_length(name) <= 200),
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'skipped')),
  skip_reason  TEXT CHECK (skip_reason IS NULL OR skip_reason IN ('no_email', 'no_contact', 'duplicate', 'suppressed', 'cancelled')),
  error        TEXT CHECK (error IS NULL OR char_length(error) <= 500),
  email_id     UUID REFERENCES public.emails(id) ON DELETE SET NULL,
  claimed_at   TIMESTAMPTZ,
  sent_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_campaign ON public.email_campaign_recipients(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_lead ON public.email_campaign_recipients(lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_campaign_recipients_sent ON public.email_campaign_recipients(account_id, sent_at) WHERE status = 'sent';

ALTER TABLE public.emails ADD COLUMN IF NOT EXISTS campaign_id UUID REFERENCES public.email_campaigns(id) ON DELETE SET NULL;

ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaign_recipients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_suppressions_select ON public.email_suppressions;
CREATE POLICY email_suppressions_select ON public.email_suppressions FOR SELECT USING (public.has_permission(account_id, 'email.bulk'));
DROP POLICY IF EXISTS email_campaigns_select ON public.email_campaigns;
CREATE POLICY email_campaigns_select ON public.email_campaigns FOR SELECT USING (public.has_permission(account_id, 'email.bulk'));
DROP POLICY IF EXISTS email_campaign_recipients_select ON public.email_campaign_recipients;
CREATE POLICY email_campaign_recipients_select ON public.email_campaign_recipients FOR SELECT USING (public.has_permission(account_id, 'email.bulk'));
REVOKE ALL ON public.email_suppressions, public.email_campaigns, public.email_campaign_recipients FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.email_suppressions, public.email_campaigns, public.email_campaign_recipients FROM authenticated;
GRANT SELECT ON public.email_suppressions, public.email_campaigns, public.email_campaign_recipients TO authenticated;
GRANT ALL ON public.email_suppressions, public.email_campaigns, public.email_campaign_recipients TO service_role;
