-- ============================================================
-- 080: Calendar and demo booking (Sprint 6)
--
--  booking_pages: one per member (keyed by the person, so it follows
--    them if they move workspace). Public slug, weekly hours, days off,
--    time zone, fixed meeting link.
--  meeting_types: what can be booked on a page ("Product demo",
--    30 min, buffers, notice, how far ahead).
--  meetings: every meeting on the CRM calendar: booked by a guest,
--    added by hand, or (Sprint 8) synced from another calendar.
--    A host can never be double-booked (exclusion constraint).
--
--  Members read their workspace's rows through RLS. All writes, and
--  everything the public booking page does, go through the API with
--  the service role, so nothing here is granted to anon.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.booking_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'),
  title TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  welcome_text TEXT CHECK (welcome_text IS NULL OR char_length(welcome_text) <= 1000),
  enabled BOOLEAN NOT NULL DEFAULT false,
  timezone TEXT NOT NULL DEFAULT 'UTC' CHECK (char_length(timezone) <= 64),
  weekly_hours JSONB NOT NULL DEFAULT '{}'::jsonb,
  date_overrides JSONB NOT NULL DEFAULT '[]'::jsonb,
  fixed_meeting_url TEXT CHECK (fixed_meeting_url IS NULL OR char_length(fixed_meeting_url) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.meeting_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_page_id UUID NOT NULL REFERENCES public.booking_pages(id) ON DELETE CASCADE,
  slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$'),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  duration_min INTEGER NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 5 AND 480),
  slot_step_min INTEGER NOT NULL DEFAULT 30 CHECK (slot_step_min BETWEEN 5 AND 240),
  buffer_before_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_min BETWEEN 0 AND 240),
  buffer_after_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_min BETWEEN 0 AND 240),
  min_notice_min INTEGER NOT NULL DEFAULT 120 CHECK (min_notice_min BETWEEN 0 AND 43200),
  max_days_ahead INTEGER NOT NULL DEFAULT 30 CHECK (max_days_ahead BETWEEN 1 AND 365),
  require_email BOOLEAN NOT NULL DEFAULT false,
  ask_company BOOLEAN NOT NULL DEFAULT true,
  enabled BOOLEAN NOT NULL DEFAULT true,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (booking_page_id, slug)
);

CREATE TABLE IF NOT EXISTS public.meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  host_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  meeting_type_id UUID REFERENCES public.meeting_types(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','cancelled','completed','no_show')),
  meeting_url TEXT CHECK (meeting_url IS NULL OR char_length(meeting_url) <= 500),
  guest_name TEXT CHECK (guest_name IS NULL OR char_length(guest_name) <= 120),
  guest_email TEXT CHECK (guest_email IS NULL OR char_length(guest_email) <= 254),
  guest_phone TEXT CHECK (guest_phone IS NULL OR char_length(guest_phone) <= 40),
  guest_timezone TEXT CHECK (guest_timezone IS NULL OR char_length(guest_timezone) <= 64),
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 4000),
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('booking_page','manual','google','outlook','calendly','ics')),
  external_ids JSONB NOT NULL DEFAULT '{}'::jsonb,
  manage_token_hash TEXT UNIQUE,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CONSTRAINT meetings_no_double_booking EXCLUDE USING gist (
    host_user_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (status = 'scheduled')
);

CREATE INDEX IF NOT EXISTS meetings_account_starts_idx ON public.meetings (account_id, starts_at);
CREATE INDEX IF NOT EXISTS meetings_host_starts_idx ON public.meetings (host_user_id, starts_at);
CREATE INDEX IF NOT EXISTS meetings_contact_idx ON public.meetings (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.booking_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;

-- A booking page is visible to the owner's workspace.
DROP POLICY IF EXISTS booking_pages_select ON public.booking_pages;
CREATE POLICY booking_pages_select ON public.booking_pages FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.profiles p
          WHERE p.id = booking_pages.user_id AND public.is_account_member(p.account_id))
);

DROP POLICY IF EXISTS meeting_types_select ON public.meeting_types;
CREATE POLICY meeting_types_select ON public.meeting_types FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.booking_pages b JOIN public.profiles p ON p.id = b.user_id
          WHERE b.id = meeting_types.booking_page_id AND public.is_account_member(p.account_id))
);

DROP POLICY IF EXISTS meetings_select ON public.meetings;
CREATE POLICY meetings_select ON public.meetings
  FOR SELECT USING (public.is_account_member(account_id));

REVOKE ALL ON public.booking_pages FROM anon, authenticated;
REVOKE ALL ON public.meeting_types FROM anon, authenticated;
REVOKE ALL ON public.meetings FROM anon, authenticated;
GRANT SELECT ON public.booking_pages TO authenticated;
GRANT SELECT ON public.meeting_types TO authenticated;
-- Everything except the guest's manage-link hash.
GRANT SELECT (id, account_id, host_user_id, meeting_type_id, contact_id, conversation_id,
  title, starts_at, ends_at, status, meeting_url, guest_name, guest_email, guest_phone,
  guest_timezone, answers, notes, source, external_ids, cancel_reason, created_by,
  created_at, updated_at)
  ON public.meetings TO authenticated;
GRANT ALL ON public.booking_pages, public.meeting_types, public.meetings TO service_role;

-- Live updates for the Calendar page.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.meetings;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
