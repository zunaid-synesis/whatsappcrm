-- ============================================================
-- 083: Calendar sync (Sprint 8)
--
--  calendar_connections: each member's linked calendars (Google,
--    Microsoft, Calendly, iCal link). Tokens, links and keys are
--    encrypted by the app (AES-GCM) and never readable by members:
--    the column grants below leave them out.
--  external_busy: busy times read from those calendars, cached so the
--    public booking page stays fast. Refreshed when older than a few
--    minutes and by the cron.
--  calendar_feeds: the private subscribe link (ICS) per member, for
--    Windows, Mac and phone calendars. Only the hash is looked up.
--  meetings: Calendly bookings don't take part in the no-double-booking
--    rule (Calendly already decided they happen); they still block slots.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.calendar_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'calendly', 'ical')),
  label TEXT CHECK (char_length(label) <= 200),
  -- The account's email / name at the provider, for display.
  external_account TEXT CHECK (char_length(external_account) <= 320),
  access_token_enc TEXT,
  refresh_token_enc TEXT,
  token_expires_at TIMESTAMPTZ,
  -- iCal: the private link. Calendly: user + organization URIs.
  ical_url_enc TEXT,
  calendly_user_uri TEXT,
  calendly_org_uri TEXT,
  webhook_id TEXT,
  webhook_key_enc TEXT,
  check_busy BOOLEAN NOT NULL DEFAULT TRUE,
  -- Google / Microsoft: write bookings as events (Meet / Teams link, invite).
  write_events BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error')),
  last_error TEXT CHECK (char_length(last_error) <= 500),
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One Google, Microsoft and Calendly link per member; several iCal links.
CREATE UNIQUE INDEX IF NOT EXISTS uq_calendar_connections_oauth
  ON public.calendar_connections (user_id, provider) WHERE provider <> 'ical';
CREATE INDEX IF NOT EXISTS idx_calendar_connections_user ON public.calendar_connections (user_id);

CREATE TABLE IF NOT EXISTS public.external_busy (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id UUID NOT NULL REFERENCES public.calendar_connections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  -- Shown only to the member themselves.
  title TEXT CHECK (char_length(title) <= 300),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_external_busy_user_time ON public.external_busy (user_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_external_busy_connection ON public.external_busy (connection_id);

CREATE TABLE IF NOT EXISTS public.calendar_feeds (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_busy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_feeds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS calendar_connections_select ON public.calendar_connections;
CREATE POLICY calendar_connections_select ON public.calendar_connections FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS external_busy_select ON public.external_busy;
CREATE POLICY external_busy_select ON public.external_busy FOR SELECT USING (user_id = auth.uid());
-- calendar_feeds: service role only (no policy for members).

REVOKE ALL ON public.calendar_connections, public.external_busy, public.calendar_feeds FROM anon, authenticated;
GRANT SELECT (id, user_id, provider, label, external_account, check_busy, write_events, status, last_error,
  last_synced_at, created_at, updated_at) ON public.calendar_connections TO authenticated;
GRANT SELECT ON public.external_busy TO authenticated;
GRANT ALL ON public.calendar_connections, public.external_busy, public.calendar_feeds TO service_role;

-- Calendly bookings are outside the no-double-booking rule.
ALTER TABLE public.meetings DROP CONSTRAINT IF EXISTS meetings_no_double_booking;
ALTER TABLE public.meetings ADD CONSTRAINT meetings_no_double_booking
  EXCLUDE USING gist (host_user_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
  WHERE (status = 'scheduled' AND source IN ('booking_page', 'manual'));

-- Find a meeting by its Google / Outlook / Calendly id.
CREATE INDEX IF NOT EXISTS idx_meetings_external_ids ON public.meetings USING gin (external_ids);
