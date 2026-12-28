-- Sprint 14: email through SendGrid.
--
--  email_config: one per account. The SendGrid API key is stored
--    encrypted (same AES-256-GCM helper as whatsapp_config). Server-only.
--    inbound_token is the secret in the Inbound Parse webhook URL.
--  emails: every email sent from the CRM or received back, per contact.
--    Kept apart from conversations/messages, which hold one WhatsApp or
--    Messenger thread per contact.

CREATE TABLE IF NOT EXISTS public.email_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES public.accounts(id) ON DELETE CASCADE,
  api_key TEXT NOT NULL,
  from_email TEXT NOT NULL CHECK (char_length(from_email) <= 320),
  from_name TEXT CHECK (from_name IS NULL OR char_length(from_name) <= 120),
  reply_to TEXT CHECK (reply_to IS NULL OR char_length(reply_to) <= 320),
  signature TEXT CHECK (signature IS NULL OR char_length(signature) <= 2000),
  inbound_token TEXT NOT NULL UNIQUE,
  last_inbound_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.email_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_config FROM anon, authenticated;
GRANT ALL ON TABLE public.email_config TO service_role;

CREATE TABLE IF NOT EXISTS public.emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE CASCADE,
  lead_id UUID REFERENCES public.leads(id) ON DELETE SET NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('out', 'in')),
  from_email TEXT NOT NULL CHECK (char_length(from_email) <= 320),
  from_name TEXT CHECK (from_name IS NULL OR char_length(from_name) <= 200),
  to_email TEXT NOT NULL CHECK (char_length(to_email) <= 320),
  subject TEXT NOT NULL DEFAULT '' CHECK (char_length(subject) <= 500),
  body_text TEXT NOT NULL DEFAULT '' CHECK (char_length(body_text) <= 100000),
  body_html TEXT CHECK (body_html IS NULL OR char_length(body_html) <= 500000),
  message_id TEXT CHECK (message_id IS NULL OR char_length(message_id) <= 500),
  in_reply_to TEXT CHECK (in_reply_to IS NULL OR char_length(in_reply_to) <= 500),
  provider_id TEXT CHECK (provider_id IS NULL OR char_length(provider_id) <= 200),
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'received')),
  error TEXT CHECK (error IS NULL OR char_length(error) <= 500),
  automated BOOLEAN NOT NULL DEFAULT false,
  attachment_count INT NOT NULL DEFAULT 0,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_emails_contact ON public.emails(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emails_account_created ON public.emails(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_emails_unread ON public.emails(account_id) WHERE direction = 'in' AND read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_emails_message_id ON public.emails(account_id, message_id) WHERE message_id IS NOT NULL;

ALTER TABLE public.emails ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS emails_select ON public.emails;
CREATE POLICY emails_select ON public.emails FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.emails FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.emails FROM authenticated;
GRANT SELECT ON public.emails TO authenticated;
GRANT ALL ON public.emails TO service_role;

-- Email threads for the Email page: one row per contact, newest first.
CREATE OR REPLACE FUNCTION public.email_threads(p_account_id UUID, p_limit INT DEFAULT 100, p_offset INT DEFAULT 0)
RETURNS TABLE (
  contact_id UUID,
  last_at TIMESTAMPTZ,
  subject TEXT,
  snippet TEXT,
  direction TEXT,
  unread BIGINT,
  total BIGINT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH last AS (
    SELECT DISTINCT ON (e.contact_id) e.contact_id, e.created_at, e.subject, left(e.body_text, 160) AS snippet, e.direction
      FROM emails e
     WHERE e.account_id = p_account_id AND e.contact_id IS NOT NULL
     ORDER BY e.contact_id, e.created_at DESC
  ), counts AS (
    SELECT e.contact_id,
           count(*) FILTER (WHERE e.direction = 'in' AND e.read_at IS NULL) AS unread,
           count(*) AS total
      FROM emails e
     WHERE e.account_id = p_account_id AND e.contact_id IS NOT NULL
     GROUP BY e.contact_id
  )
  SELECT l.contact_id, l.created_at, l.subject, l.snippet, l.direction, c.unread, c.total
    FROM last l JOIN counts c USING (contact_id)
   ORDER BY l.created_at DESC
   LIMIT greatest(1, least(p_limit, 200)) OFFSET greatest(0, p_offset);
$$;
REVOKE ALL ON FUNCTION public.email_threads(UUID, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_threads(UUID, INT, INT) TO service_role;

-- Leads can come from email too.
ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_source_check;
ALTER TABLE public.leads ADD CONSTRAINT leads_source_check
  CHECK (source IN ('manual', 'import', 'facebook', 'google_sheet', 'api', 'chat', 'email'));
