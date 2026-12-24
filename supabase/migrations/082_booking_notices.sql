-- ============================================================
-- 082: Booking confirmations, reminders and notifications (Sprint 7)
--
--  booking_pages: per-host choices for messages to the customer
--    (on/off, reminder times, WhatsApp template for outside the
--    24-hour window).
--  meetings.manage_token_enc: the guest's manage token, encrypted, so
--    reminders can carry the "change or cancel" link. Not readable by
--    members (the column grants from 080 don't include it).
--  meeting_notices: one row per message/alert sent about a meeting.
--    The unique (meeting_id, kind) row is claimed before sending, so
--    two cron runs can never send the same reminder twice. Also the
--    log shown in the chat ("confirmation sent on WhatsApp").
--  notifications: new meeting_* types and a meeting_id link.
-- ============================================================

ALTER TABLE public.booking_pages
  ADD COLUMN IF NOT EXISTS notify_customer BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS reminder_offsets_min INT[] NOT NULL DEFAULT '{1440,60}',
  ADD COLUMN IF NOT EXISTS wa_template JSONB;

ALTER TABLE public.booking_pages DROP CONSTRAINT IF EXISTS booking_pages_reminders_check;
ALTER TABLE public.booking_pages ADD CONSTRAINT booking_pages_reminders_check
  CHECK (cardinality(reminder_offsets_min) <= 4);

ALTER TABLE public.meetings
  ADD COLUMN IF NOT EXISTS manage_token_enc TEXT;

CREATE TABLE IF NOT EXISTS public.meeting_notices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- confirmation | rescheduled:<starts_at> | cancelled | reminder:<min>:<starts_at>
  kind TEXT NOT NULL CHECK (char_length(kind) <= 80),
  -- pending (claimed) | sent | skipped | failed
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  channel TEXT CHECK (channel IN ('whatsapp', 'messenger')),
  detail TEXT CHECK (char_length(detail) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (meeting_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_meeting_notices_meeting ON public.meeting_notices (meeting_id, created_at);
-- The reminder sweep looks at upcoming scheduled meetings.
CREATE INDEX IF NOT EXISTS idx_meetings_upcoming ON public.meetings (starts_at) WHERE status = 'scheduled';

ALTER TABLE public.meeting_notices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS meeting_notices_select ON public.meeting_notices;
CREATE POLICY meeting_notices_select ON public.meeting_notices FOR SELECT USING (public.is_account_member(account_id));
REVOKE ALL ON public.meeting_notices FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.meeting_notices FROM authenticated;
GRANT SELECT ON public.meeting_notices TO authenticated;
GRANT ALL ON public.meeting_notices TO service_role;

-- Notifications: meeting types + a link to the meeting.
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'meeting_booked', 'meeting_rescheduled', 'meeting_cancelled'));
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS meeting_id UUID REFERENCES public.meetings(id) ON DELETE CASCADE;
