-- ============================================================
-- 078: Softphone click-to-call (Sprint 3)
--
--  account_calling: one row per workspace. How a "Call" click turns
--    into a call: a softphone link (tel:, sip:, Teams, 3CX, a custom
--    template) and/or a server-side integration URL the CRM POSTs to
--    (signed with HMAC-SHA256) so a PBX places the call.
--    The integration secret is AES-GCM encrypted by the app.
--    Members read it through RLS, but the secret column is not granted
--    to them; writes go through the admin API (service role).
--
--  profiles.phone_extension: each agent's own extension / SIP user,
--    sent in the integration payload so the PBX rings the right desk.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.account_calling (
  account_id UUID PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT false,
  provider TEXT NOT NULL DEFAULT 'tel'
    CHECK (provider IN ('tel','sip','callto','teams','zoom','ringcentral','3cx','custom')),
  custom_template TEXT CHECK (custom_template IS NULL OR char_length(custom_template) <= 500),
  number_format TEXT NOT NULL DEFAULT 'e164'
    CHECK (number_format IN ('e164','digits','prefix')),
  dial_prefix TEXT CHECK (dial_prefix IS NULL OR dial_prefix ~ '^[0-9*#]{1,6}$'),
  sip_domain TEXT CHECK (sip_domain IS NULL OR sip_domain ~ '^[A-Za-z0-9.-]{1,253}$'),
  integration_enabled BOOLEAN NOT NULL DEFAULT false,
  integration_url TEXT CHECK (integration_url IS NULL OR char_length(integration_url) <= 1000),
  integration_secret TEXT,
  log_calls BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.account_calling ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_calling_select ON public.account_calling;
CREATE POLICY account_calling_select ON public.account_calling
  FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.account_calling FROM anon;
REVOKE ALL ON public.account_calling FROM authenticated;
-- Everything except the secret.
GRANT SELECT (account_id, enabled, provider, custom_template, number_format,
  dial_prefix, sip_domain, integration_enabled, log_calls, updated_at)
  ON public.account_calling TO authenticated;
GRANT ALL ON public.account_calling TO service_role;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone_extension TEXT
  CHECK (phone_extension IS NULL OR phone_extension ~ '^[A-Za-z0-9_.@+*#-]{1,64}$');
